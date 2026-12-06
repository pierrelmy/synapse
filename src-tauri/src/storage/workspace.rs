use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::storage_error;
use crate::domain::AppError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub kind: String,
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub project: String,
    pub due: String,
    pub inherited: bool,
    pub reminder: Option<u32>,
    pub blocked_by: u32,
}

fn read_deadline(row: &Row<'_>) -> rusqlite::Result<Deadline> {
    Ok(Deadline {
        kind: row.get(0)?,
        id: row.get(1)?,
        project_id: row.get(2)?,
        title: row.get(3)?,
        project: row.get(4)?,
        due: row.get(5)?,
        inherited: row.get(6)?,
        reminder: row.get(7)?,
        blocked_by: row.get(8)?,
    })
}

const DEADLINES: &str = "SELECT 'task' AS kind, t.id AS id, p.id AS project_id, t.title AS title,
    p.name AS project, coalesce(t.due_date, m.due_date) AS due, t.due_date IS NULL AS inherited,
    r.days_before AS reminder,
    (SELECT count(*) FROM task_dependencies d JOIN active_tasks prerequisite ON prerequisite.id=d.prerequisite_id
      WHERE d.task_id=t.id AND prerequisite.status<>'done') AS blocked_by
    FROM active_tasks t JOIN active_projects p ON p.id = t.project_id
    LEFT JOIN milestones m ON m.id = t.milestone_id
    LEFT JOIN reminders r ON r.task_id = t.id
    LEFT JOIN sessions s ON s.id = p.session_id
    WHERE coalesce(s.archived, 0) = 0 AND t.status <> 'done' AND coalesce(t.due_date, m.due_date) IS NOT NULL
    UNION ALL
    SELECT 'milestone', m.id, p.id, m.title, p.name, m.due_date, 0, r.days_before, 0
    FROM milestones m JOIN active_projects p ON p.id = m.project_id
    LEFT JOIN reminders r ON r.milestone_id = m.id
    LEFT JOIN sessions s ON s.id = p.session_id
    WHERE coalesce(s.archived, 0) = 0 AND m.status <> 'done'";

pub fn deadlines(db: &Connection) -> Result<Vec<Deadline>, AppError> {
    let mut statement = db
        .prepare(&format!(
            "{DEADLINES} ORDER BY due, title COLLATE NOCASE, id"
        ))
        .map_err(storage_error)?;
    statement
        .query_map([], read_deadline)
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)
}

#[derive(Serialize)]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    pub context: String,
    pub kind: String,
}

pub fn search(db: &Connection, query: &str) -> Result<Vec<SearchHit>, AppError> {
    let terms: Vec<_> = query.split_whitespace().map(search_text).collect();
    if terms.is_empty() || query.len() > 200 {
        return Ok(vec![]);
    }
    let mut statement = db.prepare(
        "SELECT '/projets/' || id, name, '', 'Projet', description FROM active_projects
         UNION ALL SELECT '/projets/' || t.project_id || '/taches/' || t.id, t.title, p.name, 'Tâche', ''
             FROM active_tasks t JOIN active_projects p ON p.id = t.project_id
         UNION ALL SELECT '/projets/' || m.project_id || '/jalons/' || m.id, m.title, p.name, 'Jalon', ''
             FROM milestones m JOIN active_projects p ON p.id = m.project_id
         UNION ALL SELECT '/projets/' || d.project_id || '/documents/' || d.id, d.title, p.name, 'Document',
             coalesce(d.original_name,'') || ' ' || coalesce((SELECT group_concat(tag_key,' ') FROM document_tags WHERE document_id=d.id),'')
             FROM active_documents d JOIN active_projects p ON p.id = d.project_id WHERE d.state = 'ready'
         UNION ALL SELECT '/notes/' || id, name, '', 'Cours', '' FROM courses
         UNION ALL SELECT '/notes/' || c.id || '?evaluation=' || g.id, g.name, c.name,
             CASE a.kind WHEN 'exam' THEN 'Examen' WHEN 'submission' THEN 'Remise' ELSE 'Évaluation' END,
             'Évaluation note ' || CASE a.kind WHEN 'exam' THEN 'examen' WHEN 'submission' THEN 'remise' ELSE '' END
             FROM grades g JOIN courses c ON c.id = g.course_id LEFT JOIN grade_assessments a ON a.grade_id = g.id
         UNION ALL SELECT '/sessions?session=' || id, name,
             CASE archived WHEN 1 THEN 'Archives' ELSE '' END, 'Session', 'Session'
             FROM sessions"
    ).map_err(storage_error)?;
    let mut matches = Vec::new();
    let joined = terms.join(" ");
    let rows = statement
        .query_map([], |row| {
            Ok((
                SearchHit {
                    path: row.get(0)?,
                    title: row.get(1)?,
                    context: row.get(2)?,
                    kind: row.get(3)?,
                },
                row.get::<_, String>(4)?,
            ))
        })
        .map_err(storage_error)?;
    for entry in rows {
        let (hit, keywords) = entry.map_err(storage_error)?;
        let title = search_text(&hit.title);
        let haystack = format!(
            "{title} {} {}",
            search_text(&hit.context),
            search_text(&keywords)
        );
        if terms.iter().all(|term| haystack.contains(term)) {
            let rank = if title == joined {
                0
            } else if title.starts_with(&joined) {
                1
            } else if title.contains(&joined) {
                2
            } else {
                3
            };
            matches.push((rank, title, hit));
        }
    }
    matches.sort_by(|a, b| (&a.0, &a.1, &a.2.path).cmp(&(&b.0, &b.1, &b.2.path)));
    Ok(matches
        .into_iter()
        .take(12)
        .map(|(_, _, hit)| hit)
        .collect())
}

fn search_text(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for ch in value.chars().flat_map(char::to_lowercase) {
        output.push_str(match ch {
            'à' | 'â' | 'ä' => "a",
            'ç' => "c",
            'é' | 'è' | 'ê' | 'ë' => "e",
            'î' | 'ï' => "i",
            'ô' | 'ö' => "o",
            'ù' | 'û' | 'ü' => "u",
            'ÿ' => "y",
            'œ' => "oe",
            'æ' => "ae",
            '\u{0300}'..='\u{036f}' => "",
            _ => {
                output.push(ch);
                continue;
            }
        });
    }
    output
}

#[derive(Serialize)]
pub struct Session {
    pub id: String,
    pub name: String,
    pub archived: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemberKind {
    Project,
    Course,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: String,
    pub name: String,
    pub session_id: Option<String>,
    pub kind: String,
}

#[derive(Serialize)]
pub struct Sessions {
    pub sessions: Vec<Session>,
    pub members: Vec<Member>,
}

pub fn sessions(db: &Connection) -> Result<Sessions, AppError> {
    let mut sessions = db
        .prepare(
            "SELECT id, name, archived FROM sessions ORDER BY archived, name COLLATE NOCASE, id",
        )
        .map_err(storage_error)?;
    let mut members = db.prepare(
        "SELECT id, name, session_id, 'project' FROM active_projects
         UNION ALL SELECT id, name, session_id, 'course' FROM courses ORDER BY name COLLATE NOCASE, id"
    ).map_err(storage_error)?;
    let sessions = sessions
        .query_map([], |r| {
            Ok(Session {
                id: r.get(0)?,
                name: r.get(1)?,
                archived: r.get(2)?,
            })
        })
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)?;
    let members = members
        .query_map([], |r| {
            Ok(Member {
                id: r.get(0)?,
                name: r.get(1)?,
                session_id: r.get(2)?,
                kind: r.get(3)?,
            })
        })
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)?;
    Ok(Sessions { sessions, members })
}

pub fn save_session(
    db: &Connection,
    id: Option<Uuid>,
    name: String,
    archived: bool,
) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err(AppError::Validation {
            field: "name",
            message: "Saisis un nom de 1 à 120 caractères.",
        });
    }
    let session_id = id.unwrap_or_else(Uuid::new_v4).to_string();
    let changed = match id {
        Some(_) => db.execute(
            "UPDATE sessions SET name=?2, archived=?3 WHERE id=?1",
            params![session_id, name, archived],
        ),
        None => db.execute(
            "INSERT INTO sessions (id,name,archived) VALUES (?1,?2,?3)",
            params![session_id, name, archived],
        ),
    }
    .map_err(storage_error)?;
    if changed == 0 {
        return Err(AppError::WorkspaceMissing);
    }
    Ok(session_id)
}

pub fn assign(
    db: &Connection,
    kind: MemberKind,
    id: Uuid,
    session: Option<Uuid>,
) -> Result<(), AppError> {
    let sql = match kind {
        MemberKind::Project => "UPDATE projects SET session_id=?2 WHERE id=?1",
        MemberKind::Course => "UPDATE courses SET session_id=?2 WHERE id=?1",
    };
    let changed = db
        .execute(
            sql,
            params![id.to_string(), session.map(|id| id.to_string())],
        )
        .map_err(storage_error)?;
    if changed == 0 {
        return Err(AppError::WorkspaceMissing);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReminderKind {
    Task,
    Milestone,
}

impl ReminderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Milestone => "milestone",
        }
    }
}

pub fn set_reminder(
    db: &Connection,
    kind: ReminderKind,
    id: Uuid,
    days: Option<u32>,
) -> Result<(), AppError> {
    let (kind, set, remove) = match kind {
        ReminderKind::Task => (
            "task",
            "INSERT INTO reminders(id, task_id, days_before) VALUES(?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET days_before=excluded.days_before",
            "DELETE FROM reminders WHERE id=?1",
        ),
        ReminderKind::Milestone => (
            "milestone",
            "INSERT INTO reminders(id, milestone_id, days_before) VALUES(?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET days_before=excluded.days_before",
            "DELETE FROM reminders WHERE id=?1",
        ),
    };
    let key = format!("{kind}-{id}");
    if let Some(days) = days {
        if days > 30 {
            return Err(AppError::Validation {
                field: "reminder",
                message: "Choisis entre 0 et 30 jours.",
            });
        }
        let exists = db
            .query_row(
                &format!("SELECT 1 FROM ({DEADLINES}) WHERE kind=?1 AND id=?2"),
                params![kind, id.to_string()],
                |_| Ok(()),
            )
            .optional()
            .map_err(storage_error)?
            .is_some();
        if !exists {
            return Err(AppError::WorkspaceMissing);
        }
        db.execute(set, params![key, id.to_string(), days])
            .map_err(storage_error)?;
    } else {
        db.execute(remove, [key]).map_err(storage_error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{
            ProjectInput,
            planning::{MilestoneInput, Status, TaskInput},
        },
        storage::{create_project, initialize, planning},
    };

    #[test]
    fn deadlines_use_inherited_date_and_archive_filters_without_hiding_search_results() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let project: Uuid = create_project(
            &db,
            ProjectInput {
                name: "Équipe".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        let milestone: Uuid = planning::save_milestone(
            &db,
            project,
            None,
            MilestoneInput {
                title: "Remise".into(),
                status: Status::Todo,
                due_date: "2027-02-20".into(),
            },
        )
        .unwrap()
        .parse()
        .unwrap();
        let task: Uuid = planning::save_task(
            &db,
            project,
            None,
            TaskInput {
                title: "Réviser".into(),
                status: Status::Todo,
                parent_id: None,
                milestone_id: Some(milestone),
                start_date: None,
                due_date: None,
            },
        )
        .unwrap()
        .parse()
        .unwrap();
        set_reminder(&db, ReminderKind::Task, task, Some(2)).unwrap();
        planning::save_milestone(
            &db,
            project,
            Some(milestone),
            MilestoneInput {
                title: "Remise".into(),
                status: Status::Todo,
                due_date: "2027-03-20".into(),
            },
        )
        .unwrap();
        let entries = deadlines(&db).unwrap();
        let entry = entries.iter().find(|row| row.kind == "task").unwrap();
        assert!(entry.inherited);
        assert_eq!((&*entry.due, entry.reminder), ("2027-03-20", Some(2)));
        let saved_id = save_session(&db, None, "Hiver".into(), true).unwrap();
        assert_eq!(sessions(&db).unwrap().sessions[0].id, saved_id);
        let id = saved_id.parse().unwrap();
        assign(&db, MemberKind::Project, project, Some(id)).unwrap();
        assert!(deadlines(&db).unwrap().is_empty());
        assert_eq!(search(&db, "equipe reviser").unwrap()[0].kind, "Tâche");
        let hit = search(&db, "session hiver").unwrap().remove(0);
        assert_eq!(hit.path, format!("/sessions?session={id}"));
        assert_eq!(hit.context, "Archives");
        assert_eq!(
            save_session(&db, Some(id), "Hiver".into(), false).unwrap(),
            saved_id
        );
        assert_eq!(deadlines(&db).unwrap().len(), 2);
    }
}
