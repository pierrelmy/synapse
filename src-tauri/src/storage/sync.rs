use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::grades;
use crate::domain::{
    ProjectInput,
    grades::{CourseInput, GradeInput},
    planning::{MilestoneInput, TaskInput},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Kind {
    Project,
    Milestone,
    Task,
    Course,
    Grade,
}

impl Kind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Milestone => "milestone",
            Self::Task => "task",
            Self::Course => "course",
            Self::Grade => "grade",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Record {
    pub kind: Kind,
    pub id: Uuid,
    pub schema_version: u32,
    // None represents a durable deletion, including when a peer has never seen this record.
    pub payload: Option<serde_json::Value>,
}

#[derive(Debug)]
pub(crate) struct Upload {
    pub record: Record,
    pub revision: String,
    pub base_version: Option<String>,
}

#[derive(Debug)]
pub(crate) struct Download {
    pub record: Record,
    pub remote_version: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PendingReason {
    LocalChange,
    Relations,
    CourseWeight,
}

#[derive(Debug)]
pub(crate) struct PendingDownload {
    pub change: Download,
    pub reason: PendingReason,
}

fn transaction(connection: &Connection) -> rusqlite::Result<Transaction<'_>> {
    Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
}

fn read_record(
    row: &rusqlite::Row<'_>,
    kind: usize,
    id: usize,
    payload: usize,
) -> rusqlite::Result<Record> {
    let kind = match row.get_ref(kind)?.as_str().ok() {
        Some("project") => Kind::Project,
        Some("milestone") => Kind::Milestone,
        Some("task") => Kind::Task,
        Some("course") => Kind::Course,
        Some("grade") => Kind::Grade,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    Ok(Record {
        kind,
        id: row.get::<_, String>(id)?.parse().map_err(invalid_data)?,
        schema_version: 1,
        payload: row
            .get::<_, Option<String>>(payload)?
            .map(|value| serde_json::from_str(&value).map_err(invalid_data))
            .transpose()?,
    })
}

fn invalid_data(error: impl std::error::Error + Send + Sync + 'static) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(error))
}

pub(crate) fn uploads(connection: &Connection, limit: u32) -> rusqlite::Result<Vec<Upload>> {
    let mut statement = connection.prepare(
        "SELECT o.kind, o.id, r.payload, o.revision, v.remote_version
         FROM sync_outbox o
         LEFT JOIN sync_registry r ON (r.kind, r.id) = (o.kind, o.id)
         LEFT JOIN sync_versions v ON (v.kind, v.id) = (o.kind, o.id)
         WHERE NOT EXISTS (SELECT 1 FROM sync_inbox i WHERE (i.kind, i.id) = (o.kind, o.id))
         ORDER BY o.kind, o.id LIMIT ?1",
    )?;
    statement
        .query_map([limit], |row| {
            Ok(Upload {
                record: read_record(row, 0, 1, 2)?,
                revision: row.get(3)?,
                base_version: row.get(4)?,
            })
        })?
        .collect()
}

fn version(connection: &Connection, record: &Record) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT remote_version FROM sync_versions WHERE kind = ?1 AND id = ?2",
            params![record.kind.as_str(), record.id.to_string()],
            |row| row.get(0),
        )
        .optional()
}

fn set_version(
    connection: &Connection,
    record: &Record,
    remote_version: &str,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO sync_versions (kind, id, remote_version) VALUES (?1, ?2, ?3)
         ON CONFLICT(kind, id) DO UPDATE SET remote_version = excluded.remote_version",
        params![record.kind.as_str(), record.id.to_string(), remote_version],
    )?;
    Ok(())
}

// The transport uses a conditional remote write and serializes uploads per record.
pub(crate) fn acknowledge(
    connection: &Connection,
    upload: &Upload,
    remote_version: &str,
) -> rusqlite::Result<bool> {
    let tx = transaction(connection)?;
    let known_version = version(&tx, &upload.record)?;
    if known_version == upload.base_version {
        set_version(&tx, &upload.record, remote_version)?;
    } else if known_version.as_deref() != Some(remote_version) {
        return Ok(false);
    }
    tx.execute(
        "DELETE FROM sync_outbox WHERE kind = ?1 AND id = ?2 AND revision = ?3",
        params![
            upload.record.kind.as_str(),
            upload.record.id.to_string(),
            upload.revision
        ],
    )?;
    apply_inbox(&tx)?;
    tx.commit()?;
    Ok(true)
}

pub(crate) fn cursor(connection: &Connection) -> rusqlite::Result<Option<String>> {
    connection.query_row("SELECT cursor FROM sync_state WHERE id = 1", [], |row| {
        row.get(0)
    })
}

// Batches come from one ordered feed. The cursor is committed with the inbox and the registry.
#[cfg(test)]
pub(crate) fn receive(
    connection: &Connection,
    previous_cursor: Option<&str>,
    next_cursor: &str,
    changes: &[Download],
) -> rusqlite::Result<()> {
    receive_with_echoes(connection, previous_cursor, next_cursor, changes, &[])
}

pub(crate) fn receive_with_echoes(
    connection: &Connection,
    previous_cursor: Option<&str>,
    next_cursor: &str,
    changes: &[Download],
    echoes: &[(Record, String, String)],
) -> rusqlite::Result<()> {
    let tx = transaction(connection)?;
    let known_cursor = cursor(&tx)?;
    if previous_cursor == Some(next_cursor) {
        return Err(rusqlite::Error::InvalidQuery);
    }
    if known_cursor.as_deref() == Some(next_cursor) {
        return Ok(());
    }
    if known_cursor.as_deref() != previous_cursor {
        return Err(rusqlite::Error::InvalidQuery);
    }
    // A persisted device ID lets a pull acknowledge a successful upload even
    // when the response was lost or a newer local revision is already queued.
    for (record, remote_version, revision) in echoes {
        decode_change(record)?;
        set_version(&tx, record, remote_version)?;
        tx.execute(
            "DELETE FROM sync_outbox WHERE kind = ?1 AND id = ?2 AND revision = ?3",
            params![record.kind.as_str(), record.id.to_string(), revision],
        )?;
        tx.execute(
            "DELETE FROM sync_inbox WHERE kind = ?1 AND id = ?2",
            params![record.kind.as_str(), record.id.to_string()],
        )?;
    }
    for change in changes {
        decode_change(&change.record)?;
        if version(&tx, &change.record)?.as_deref() == Some(&change.remote_version) {
            continue;
        }
        let payload = change
            .record
            .payload
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(invalid_data)?;
        tx.execute(
            "INSERT INTO sync_inbox (kind, id, remote_version, payload) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(kind, id) DO UPDATE SET remote_version = excluded.remote_version,
                payload = excluded.payload, weight_blocked = 0",
            params![
                change.record.kind.as_str(),
                change.record.id.to_string(),
                change.remote_version,
                payload
            ],
        )?;
    }
    apply_inbox(&tx)?;
    tx.execute(
        "UPDATE sync_state SET cursor = ?1 WHERE id = 1",
        [next_cursor],
    )?;
    tx.commit()
}

pub(crate) fn pending_downloads(connection: &Connection) -> rusqlite::Result<Vec<PendingDownload>> {
    let mut statement = connection.prepare(
        "SELECT i.kind, i.id, i.payload, i.remote_version, o.revision IS NOT NULL, i.weight_blocked
         FROM sync_inbox i LEFT JOIN sync_outbox o ON (o.kind, o.id) = (i.kind, i.id)
         ORDER BY i.kind, i.id",
    )?;
    statement
        .query_map([], |row| {
            Ok(PendingDownload {
                change: Download {
                    record: read_record(row, 0, 1, 2)?,
                    remote_version: row.get(3)?,
                },
                reason: if row.get(4)? {
                    PendingReason::LocalChange
                } else if row.get(5)? {
                    PendingReason::CourseWeight
                } else {
                    PendingReason::Relations
                },
            })
        })?
        .collect()
}

fn apply_inbox(tx: &Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute("UPDATE sync_state SET applying = 1 WHERE id = 1", [])?;
    loop {
        let mut progressed = false;
        for pending in pending_downloads(tx)? {
            let Download {
                record,
                remote_version,
            } = pending.change;
            if version(tx, &record)?.as_deref() != Some(&remote_version) {
                if pending.reason == PendingReason::LocalChange {
                    continue;
                }
                let result = apply(tx, &record)?;
                if result != ApplyResult::Applied {
                    let weight_blocked = result == ApplyResult::CourseWeight;
                    if weight_blocked != (pending.reason == PendingReason::CourseWeight) {
                        tx.execute(
                            "UPDATE sync_inbox SET weight_blocked = ?3 WHERE kind = ?1 AND id = ?2",
                            params![record.kind.as_str(), record.id.to_string(), weight_blocked],
                        )?;
                    }
                    continue;
                }
                set_version(tx, &record, &remote_version)?;
            }
            tx.execute(
                "DELETE FROM sync_inbox WHERE kind = ?1 AND id = ?2",
                params![record.kind.as_str(), record.id.to_string()],
            )?;
            progressed = true;
        }
        if !progressed {
            break;
        }
    }
    tx.execute("UPDATE sync_state SET applying = 0 WHERE id = 1", [])?;
    Ok(())
}

#[derive(Deserialize)]
struct ProjectData {
    #[serde(flatten)]
    input: ProjectInput,
    created_at: String,
    updated_at: String,
}

#[derive(Deserialize)]
struct MilestoneData {
    project_id: Uuid,
    #[serde(flatten)]
    input: MilestoneInput,
}

#[derive(Deserialize)]
struct TaskData {
    project_id: Uuid,
    #[serde(flatten)]
    input: TaskInput,
}

#[derive(Deserialize)]
struct GradeData {
    course_id: Uuid,
    #[serde(flatten)]
    input: GradeInput,
    #[serde(skip)]
    has_date: bool,
}

fn decode<T: serde::de::DeserializeOwned>(payload: &serde_json::Value) -> rusqlite::Result<T> {
    serde_json::from_value(payload.clone()).map_err(invalid_data)
}

enum Change {
    Delete,
    Project(ProjectData),
    Milestone(MilestoneData),
    Task(TaskData),
    Course(CourseInput),
    Grade(GradeData),
}

fn decode_change(record: &Record) -> rusqlite::Result<Change> {
    if record.schema_version != 1 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let Some(payload) = &record.payload else {
        return Ok(Change::Delete);
    };
    let invalid = |_| rusqlite::Error::InvalidQuery;
    Ok(match record.kind {
        Kind::Project => {
            let mut data: ProjectData = decode(payload)?;
            data.input = data.input.validate().map_err(invalid)?;
            Change::Project(data)
        }
        Kind::Milestone => {
            let mut data: MilestoneData = decode(payload)?;
            data.input = data.input.validate().map_err(invalid)?;
            Change::Milestone(data)
        }
        Kind::Task => {
            let mut data: TaskData = decode(payload)?;
            data.input = data.input.validate().map_err(invalid)?;
            Change::Task(data)
        }
        Kind::Course => Change::Course(
            decode::<CourseInput>(payload)?
                .validate()
                .map_err(invalid)?,
        ),
        Kind::Grade => {
            let mut data: GradeData = decode(payload)?;
            data.input = data.input.validate().map_err(invalid)?;
            // Older clients omit the date. An explicit null clears it.
            data.has_date = payload.get("date").is_some();
            Change::Grade(data)
        }
    })
}

#[derive(PartialEq, Eq)]
enum ApplyResult {
    Applied,
    AwaitingRelations,
    CourseWeight,
}

fn apply(connection: &Connection, record: &Record) -> rusqlite::Result<ApplyResult> {
    let id = record.id.to_string();
    match decode_change(record)? {
        Change::Delete => {
            return Ok(if apply_deletion(connection, record.kind, &id)? {
                ApplyResult::Applied
            } else {
                ApplyResult::AwaitingRelations
            });
        }
        Change::Project(data) => {
            let input = data.input;
            connection.execute(
                "INSERT INTO projects (id, name, description, repository_url, accent, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
                   repository_url = excluded.repository_url, accent = excluded.accent,
                   created_at = excluded.created_at, updated_at = excluded.updated_at",
                params![id, input.name, input.description, input.repository_url,
                        input.accent.map(crate::domain::Accent::as_str), data.created_at, data.updated_at],
            )?;
        }
        Change::Milestone(data) => {
            let project = data.project_id.to_string();
            if !project_available(connection, &project, record.kind, &id)? {
                return Ok(ApplyResult::AwaitingRelations);
            }
            connection.execute(
                "INSERT INTO milestones (id, project_id, title, status, due_date) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET title = excluded.title, status = excluded.status, due_date = excluded.due_date",
                params![id, project, data.input.title, data.input.status.as_str(), data.input.due_date],
            )?;
        }
        Change::Task(data) => {
            let project = data.project_id.to_string();
            let input = data.input;
            let parent = input.parent_id.map(|id| id.to_string());
            let milestone = input.milestone_id.map(|id| id.to_string());
            if !project_available(connection, &project, record.kind, &id)?
                || !task_relations_ready(
                    connection,
                    &project,
                    &id,
                    parent.as_deref(),
                    milestone.as_deref(),
                )?
            {
                return Ok(ApplyResult::AwaitingRelations);
            }
            connection.execute(
                "INSERT INTO tasks (id, project_id, title, status, parent_id, milestone_id, start_date, due_date)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET title = excluded.title, status = excluded.status,
                   parent_id = excluded.parent_id, milestone_id = excluded.milestone_id,
                   start_date = excluded.start_date, due_date = excluded.due_date",
                params![id, project, input.title, input.status.as_str(), parent, milestone, input.start_date, input.due_date],
            )?;
        }
        Change::Course(input) => {
            connection.execute(
                "INSERT INTO courses (id, name, pass_threshold) VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, pass_threshold = excluded.pass_threshold",
                params![id, input.name, input.pass_threshold],
            )?;
        }
        Change::Grade(data) => return apply_grade(connection, &id, data),
    }
    Ok(ApplyResult::Applied)
}

fn apply_grade(
    connection: &Connection,
    id: &str,
    data: GradeData,
) -> rusqlite::Result<ApplyResult> {
    let course = data.course_id.to_string();
    let input = data.input;
    let (project, milestone, task) = grades::target_columns(input.target);
    let relations_ready: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM courses WHERE id = ?1)
            AND NOT EXISTS(SELECT 1 FROM grades WHERE id = ?2 AND course_id <> ?1)
            AND (?3 IS NULL OR EXISTS(SELECT 1 FROM projects WHERE id = ?3))
            AND (?4 IS NULL OR EXISTS(SELECT 1 FROM milestones WHERE id = ?4))
            AND (?5 IS NULL OR EXISTS(SELECT 1 FROM tasks WHERE id = ?5))",
        params![course, id, project, milestone, task],
        |row| row.get(0),
    )?;
    if !relations_ready {
        return Ok(ApplyResult::AwaitingRelations);
    }
    if !grades::weight_fits(connection, &course, id, input.weight)? {
        return Ok(ApplyResult::CourseWeight);
    }
    connection.execute(
        "INSERT INTO grades (id, course_id, name, score, weight, project_id, milestone_id, task_id, date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, score = excluded.score, weight = excluded.weight,
            project_id = excluded.project_id, milestone_id = excluded.milestone_id, task_id = excluded.task_id,
            date = CASE WHEN ?10 THEN excluded.date ELSE grades.date END,
            points_earned = CASE WHEN grades.score IS excluded.score THEN grades.points_earned END,
            points_max = CASE WHEN grades.score IS excluded.score THEN grades.points_max END",
        params![id, course, input.name, input.score, input.weight, project, milestone, task, input.date, data.has_date],
    )?;
    Ok(ApplyResult::Applied)
}

fn project_available(
    connection: &Connection,
    project: &str,
    kind: Kind,
    id: &str,
) -> rusqlite::Result<bool> {
    let sql = match kind {
        Kind::Milestone => "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)
                            AND NOT EXISTS(SELECT 1 FROM milestones WHERE id = ?2 AND project_id <> ?1)",
        Kind::Task => "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)
                       AND NOT EXISTS(SELECT 1 FROM tasks WHERE id = ?2 AND project_id <> ?1)",
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    connection.query_row(sql, params![project, id], |row| row.get(0))
}

fn task_relations_ready(
    connection: &Connection,
    project: &str,
    id: &str,
    parent: Option<&str>,
    milestone: Option<&str>,
) -> rusqlite::Result<bool> {
    match super::planning::validate_parent(connection, project, parent, id) {
        Ok(()) => (),
        Err(crate::domain::AppError::Validation { .. }) => return Ok(false),
        Err(_) => return Err(rusqlite::Error::InvalidQuery),
    }
    connection.query_row(
        "SELECT ?2 IS NULL OR EXISTS(SELECT 1 FROM milestones WHERE project_id = ?1 AND id = ?2)",
        params![project, milestone],
        |row| row.get(0),
    )
}

fn apply_deletion(connection: &Connection, kind: Kind, id: &str) -> rusqlite::Result<bool> {
    // Delete dependencies through their own changes. In particular, an incoming project
    // deletion must never cascade into local documents outside the sync scope.
    // Explicit grade changes also prevent cascades from discarding local grades
    // or silently changing their links before a remote conflict is resolved.
    let (delete, blocked) = match kind {
        Kind::Project => (
            "DELETE FROM projects WHERE id = ?1",
            Some(
                "SELECT EXISTS(SELECT 1 FROM documents WHERE project_id = ?1)
                 OR EXISTS(SELECT 1 FROM tasks WHERE project_id = ?1)
                 OR EXISTS(SELECT 1 FROM milestones WHERE project_id = ?1)
                 OR EXISTS(SELECT 1 FROM grades WHERE project_id = ?1)",
            ),
        ),
        Kind::Milestone => (
            "DELETE FROM milestones WHERE id = ?1",
            Some(
                "SELECT EXISTS(SELECT 1 FROM tasks WHERE milestone_id = ?1)
                 OR EXISTS(SELECT 1 FROM grades WHERE milestone_id = ?1)",
            ),
        ),
        Kind::Task => (
            "DELETE FROM tasks WHERE id = ?1",
            Some(
                "SELECT EXISTS(SELECT 1 FROM tasks WHERE parent_id = ?1)
                 OR EXISTS(SELECT 1 FROM grades WHERE task_id = ?1)",
            ),
        ),
        Kind::Course => (
            "DELETE FROM courses WHERE id = ?1",
            Some("SELECT EXISTS(SELECT 1 FROM grades WHERE course_id = ?1)"),
        ),
        Kind::Grade => ("DELETE FROM grades WHERE id = ?1", None),
    };
    if let Some(blocked) = blocked
        && connection.query_row(blocked, [id], |row| row.get::<_, bool>(0))?
    {
        return Ok(false);
    }
    connection.execute(delete, [id])?;
    Ok(true)
}

pub(crate) fn resolve(
    connection: &Connection,
    kind: Kind,
    id: Uuid,
    expected_version: &str,
    keep_local: bool,
) -> rusqlite::Result<bool> {
    let tx = transaction(connection)?;
    let record_id = id.to_string();
    let remote = tx.query_row(
        "SELECT i.remote_version FROM sync_inbox i JOIN sync_outbox o ON (i.kind, i.id) = (o.kind, o.id)
         WHERE i.kind = ?1 AND i.id = ?2 AND i.remote_version = ?3",
        params![kind.as_str(), record_id, expected_version],
        |row| row.get::<_, String>(0),
    ).optional()?;
    let Some(remote) = remote else {
        return Ok(false);
    };
    if keep_local {
        let record = Record {
            kind,
            id,
            schema_version: 1,
            payload: None,
        };
        set_version(&tx, &record, &remote)?;
        tx.execute(
            "DELETE FROM sync_inbox WHERE kind=?1 AND id=?2",
            params![kind.as_str(), record_id],
        )?;
    } else {
        tx.execute(
            "DELETE FROM sync_outbox WHERE kind=?1 AND id=?2",
            params![kind.as_str(), record_id],
        )?;
        apply_inbox(&tx)?;
    }
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
mod tests;
