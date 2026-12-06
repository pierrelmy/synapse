use std::{
    fs::{self, File},
    io::{self, BufReader, Read},
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OpenFlags, OptionalExtension, blob::ZeroBlob, params};
use serde::Serialize;
use uuid::Uuid;

use super::{Store, attachments::lock_imports};
use crate::domain::{AppError, documents::AttachmentKey};

const MAGIC: i32 = 0x4e585331;
const MAX_ATTACHMENT: u64 = 100 * 1024 * 1024;
const MAX_ARCHIVE: u64 = 64 * 1024 * 1024 * 1024;

// Keep archive transport metadata and account credentials out of the restored database.
const TABLES: &[(&str, &str)] = &[
    ("sessions", "id,name,archived"),
    (
        "projects",
        "id,name,description,repository_url,created_at,updated_at,accent,session_id,trashed_at",
    ),
    ("courses", "id,name,pass_threshold,session_id"),
    ("milestones", "id,project_id,title,due_date,status"),
    (
        "tasks",
        "id,project_id,title,status,parent_id,milestone_id,due_date,start_date,trashed_at",
    ),
    (
        "grades",
        "id,course_id,name,score,weight,project_id,milestone_id,task_id,points_earned,points_max,date",
    ),
    (
        "documents",
        "id,project_id,title,kind,markdown,original_name,extension,state,trashed_at",
    ),
    ("tags", "project_id,key,label"),
    ("document_tags", "project_id,document_id,tag_key"),
    ("reminders", "id,task_id,milestone_id,days_before"),
    ("preferences", "id,appearance"),
    ("inbox_items", "id,title,kind,due,created_at"),
    ("task_dependencies", "project_id,task_id,prerequisite_id"),
    ("course_letters", "course_id,label,threshold"),
    ("item_history", "id,kind,subject,recorded_at,snapshot"),
    (
        "course_meetings",
        "id,course_id,start_date,end_date,start_time,end_time,time_zone,format,interval_weeks,weekdays",
    ),
    ("calendar_hidden_courses", "course_id"),
    (
        "calendar_settings",
        "id,show_all_courses,view,session_id,project_id",
    ),
    (
        "grade_assessments",
        "grade_id,kind,start_time,time_zone,reminder_hours",
    ),
    (
        "course_meeting_exceptions",
        "meeting_id,original_date,moved_date,start_time,end_time",
    ),
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub token: Uuid,
    pub projects: u32,
    pub courses: u32,
    pub grades: u32,
    pub documents: u32,
    pub attachments: u32,
}

fn failed(_: impl std::fmt::Debug) -> AppError {
    AppError::BackupFailed
}
fn invalid(_: impl std::fmt::Debug) -> AppError {
    AppError::BackupInvalid
}

pub fn directory(store: &Store) -> Result<PathBuf, AppError> {
    let root = store
        .path
        .parent()
        .ok_or(AppError::BackupFailed)?
        .join("backups");
    fs::create_dir_all(&root).map_err(failed)?;
    Ok(root)
}

pub fn export(store: &Store, path: &Path) -> Result<(), AppError> {
    let root = store.attachments_dir()?;
    let _files = lock_imports(&root)?;
    let path_text = path.to_str().ok_or(AppError::BackupFailed)?;
    if path.exists() {
        return Err(AppError::BackupFailed);
    }
    let result = store.access(|db| {
        db.execute("VACUUM INTO ?1", [path_text]).map_err(failed)?;
        write_archive(path, &root)
    });
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

fn write_archive(path: &Path, root: &Path) -> Result<(), AppError> {
    let mut archive = Connection::open(path).map_err(failed)?;
    archive
        .pragma_update(None, "foreign_keys", true)
        .map_err(failed)?;
    let tx = archive.transaction().map_err(failed)?;
    tx.pragma_update(None, "application_id", MAGIC)
        .map_err(failed)?;
    tx.execute_batch(
        "DELETE FROM documents WHERE state <> 'ready';
         UPDATE sync_state SET cursor=NULL, applying=0 WHERE id=1;
         DELETE FROM sync_outbox; DELETE FROM sync_inbox; DELETE FROM sync_versions;
         UPDATE cloud_settings SET enabled=0, scope=NULL, last_sync=NULL, device=lower(hex(randomblob(16))) WHERE id=1;
         CREATE TABLE archive_attachments (name TEXT NOT NULL UNIQUE, bytes BLOB NOT NULL) STRICT;",
    ).map_err(failed)?;
    for name in attachment_names(&tx)? {
        let path = root.join(&name);
        let metadata = fs::symlink_metadata(&path).map_err(failed)?;
        if !metadata.is_file() || metadata.len() > MAX_ATTACHMENT {
            return Err(AppError::BackupFailed);
        }
        let mut file = File::open(path).map_err(failed)?;
        tx.execute(
            "INSERT INTO archive_attachments(name, bytes) VALUES(?1,?2)",
            params![name, ZeroBlob(metadata.len())],
        )
        .map_err(failed)?;
        let mut blob = tx
            .blob_open(
                "main",
                "archive_attachments",
                "bytes",
                tx.last_insert_rowid(),
                false,
            )
            .map_err(failed)?;
        if io::copy(&mut file, &mut blob).map_err(failed)? != metadata.len() {
            return Err(AppError::BackupFailed);
        }
    }
    tx.commit().map_err(failed)?;
    drop(archive);
    File::open(path)
        .and_then(|file| file.sync_all())
        .map_err(failed)
}

fn attachment_names(db: &Connection) -> Result<Vec<String>, AppError> {
    let mut statement = db
        .prepare("SELECT id, extension FROM documents WHERE kind='attachment' AND state='ready'")
        .map_err(invalid)?;
    statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(invalid)?
        .map(|row| {
            let (id, ext) = row.map_err(invalid)?;
            let parsed = id.parse::<Uuid>().map_err(invalid)?;
            if parsed.to_string() != id {
                return Err(AppError::BackupInvalid);
            }
            AttachmentKey::new(parsed, ext)
                .map(|key| key.filename())
                .map_err(invalid)
        })
        .collect()
}

fn tables_for_version(version: u32) -> &'static [(&'static str, &'static str)] {
    match version {
        9 => &TABLES[..11],
        10 | 11 => &TABLES[..15],
        12 => &TABLES[..18],
        _ => TABLES,
    }
}

fn open_archive(path: &Path) -> Result<Connection, AppError> {
    let archive = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(invalid)?;
    archive
        .pragma_update(None, "trusted_schema", false)
        .map_err(invalid)?;
    let signature: i32 = archive
        .pragma_query_value(None, "application_id", |r| r.get(0))
        .map_err(invalid)?;
    let version: u32 = archive
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(invalid)?;
    if signature != MAGIC || !(9..=super::MIGRATIONS.len()).contains(&(version as usize)) {
        return Err(AppError::BackupInvalid);
    }
    for table in tables_for_version(version)
        .iter()
        .map(|(table, _)| *table)
        .chain(["archive_attachments"])
    {
        let kind: Option<String> = archive
            .query_row(
                "SELECT type FROM sqlite_schema WHERE name=?1",
                [table],
                |r| r.get(0),
            )
            .optional()
            .map_err(invalid)?;
        if kind.as_deref() != Some("table") {
            return Err(AppError::BackupInvalid);
        }
    }
    let clean: String = archive
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(invalid)?;
    if clean != "ok" {
        return Err(AppError::BackupInvalid);
    }
    Ok(archive)
}

pub fn stage(store: &Store, source: &Path) -> Result<Preview, AppError> {
    let token = Uuid::new_v4();
    let path = staged_path(store, token)?;
    let result = (|| {
        let source = File::open(source).map_err(invalid)?;
        let mut file = File::create_new(&path).map_err(failed)?;
        if io::copy(&mut source.take(MAX_ARCHIVE + 1), &mut file).map_err(failed)? > MAX_ARCHIVE {
            return Err(AppError::BackupInvalid);
        }
        file.sync_all().map_err(failed)?;
        let archive = open_archive(&path)?;
        let attachments = attachment_names(&archive)?.len() as u32;
        let (projects, courses, grades, documents, blobs): (u32, u32, u32, u32, u32) = archive
            .query_row(
                "SELECT (SELECT count(*) FROM projects), (SELECT count(*) FROM courses),
                    (SELECT count(*) FROM grades), (SELECT count(*) FROM documents),
                    (SELECT count(*) FROM archive_attachments)",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(invalid)?;
        if attachments != blobs {
            return Err(AppError::BackupInvalid);
        }
        Ok(Preview {
            token,
            projects,
            courses,
            grades,
            documents,
            attachments,
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

fn staged_path(store: &Store, token: Uuid) -> Result<PathBuf, AppError> {
    Ok(directory(store)?.join(format!("preview-{token}.synapsebackup")))
}

pub fn discard(store: &Store, token: Uuid) -> Result<(), AppError> {
    match fs::remove_file(staged_path(store, token)?) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(failed(error)),
    }
}

pub fn restore(store: &Store, token: Uuid) -> Result<(), AppError> {
    let path = staged_path(store, token)?;
    let archive = open_archive(&path)?;
    // A recovery copy is made before the replacement and kept inside the app's data directory.
    let safety = directory(store)?.join(format!(
        "avant-restauration-{}.synapsebackup",
        Uuid::new_v4()
    ));
    let _cloud_gate = super::cloud::GATE.lock().map_err(failed)?;
    let root = store.attachments_dir()?;
    let _files = lock_imports(&root)?;
    let mut installed = Vec::new();
    let result = store.access(|db| {
        db.execute(
            "VACUUM INTO ?1",
            [safety.to_str().ok_or(AppError::BackupFailed)?],
        )
        .map_err(failed)?;
        write_archive(&safety, &root)?;
        for name in attachment_names(&archive)? {
            install_attachment(&archive, &root, &name, &mut installed)?;
        }
        db.pragma_update(None, "trusted_schema", false)
            .map_err(failed)?;
        let restored = replace_rows(db, &path);
        let _ = db.pragma_update(None, "trusted_schema", true);
        restored
    });
    if result.is_err() {
        for path in installed {
            let _ = fs::remove_file(path);
        }
        return result;
    }
    let _ = discard(store, token);
    Ok(())
}

fn install_attachment(
    archive: &Connection,
    root: &Path,
    name: &str,
    installed: &mut Vec<PathBuf>,
) -> Result<(), AppError> {
    let (rowid, size, kind): (i64, i64, String) = archive
        .query_row(
            "SELECT rowid, length(bytes), typeof(bytes) FROM archive_attachments WHERE name=?1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(invalid)?;
    let size = u64::try_from(size).map_err(invalid)?;
    if size > MAX_ATTACHMENT || kind != "blob" {
        return Err(AppError::BackupInvalid);
    }
    let mut blob = archive
        .blob_open("main", "archive_attachments", "bytes", rowid, true)
        .map_err(invalid)?;
    let output = root.join(name);
    if let Ok(metadata) = fs::symlink_metadata(&output) {
        if !metadata.is_file() || metadata.len() != size {
            return Err(AppError::BackupFailed);
        }
        let mut file = BufReader::new(File::open(&output).map_err(failed)?);
        let mut expected = [0; 32 * 1024];
        let mut actual = [0; 32 * 1024];
        loop {
            let bytes = blob.read(&mut expected).map_err(invalid)?;
            if bytes == 0 {
                return Ok(());
            }
            file.read_exact(&mut actual[..bytes]).map_err(failed)?;
            if expected[..bytes] != actual[..bytes] {
                return Err(AppError::BackupFailed);
            }
        }
    }

    let mut file = File::create_new(&output).map_err(failed)?;
    installed.push(output);
    if io::copy(&mut blob, &mut file).map_err(failed)? != size {
        return Err(AppError::BackupInvalid);
    }
    file.sync_all().map_err(failed)?;
    File::open(root)
        .and_then(|directory| directory.sync_all())
        .map_err(failed)
}

fn replace_rows(db: &Connection, path: &Path) -> Result<(), AppError> {
    let uri = url::Url::from_file_path(path).map_err(invalid)?;
    let read_only = format!("{uri}?mode=ro");
    db.execute("ATTACH DATABASE ?1 AS archive", [read_only])
        .map_err(invalid)?;
    let outcome = (|| {
        let version: u32 = db
            .query_row("PRAGMA archive.user_version", [], |row| row.get(0))
            .map_err(invalid)?;
        let tx = db.unchecked_transaction().map_err(failed)?;
        tx.execute_batch(
            "PRAGMA defer_foreign_keys=ON;
             UPDATE sync_state SET cursor=NULL, applying=1 WHERE id=1;",
        )
        .map_err(failed)?;
        for (table, _) in TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM main.{table}"), [])
                .map_err(failed)?;
        }
        for (table, columns) in tables_for_version(version) {
            let columns = if *table == "calendar_settings" && version < 14 {
                "id,show_all_courses"
            } else if version < 11 {
                columns.trim_end_matches(",date")
            } else {
                columns
            };
            let columns = if version == 9 {
                columns
                    .trim_end_matches(",trashed_at")
                    .trim_end_matches(",points_earned,points_max")
            } else {
                columns
            };
            let filter = if *table == "item_history" {
                " WHERE kind <> 'grade'"
            } else {
                ""
            };
            tx.execute(
                &format!(
                    "INSERT INTO main.{table}({columns}) SELECT {columns} FROM archive.{table}{filter}"
                ),
                [],
            )
            .map_err(invalid)?;
        }
        let excessive_weight: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM grades GROUP BY course_id HAVING sum(weight) > 10000)",
                [],
                |row| row.get(0),
            )
            .map_err(invalid)?;
        if excessive_weight {
            return Err(AppError::BackupInvalid);
        }
        tx.execute_batch(
            "DELETE FROM sync_outbox; DELETE FROM sync_inbox; DELETE FROM sync_versions;
             INSERT INTO sync_outbox(kind,id,revision)
                SELECT kind,id,lower(hex(randomblob(16))) FROM sync_registry;
             UPDATE sync_state SET applying=0 WHERE id=1;
             UPDATE cloud_settings SET enabled=0, last_sync=NULL, device=lower(hex(randomblob(16))) WHERE id=1;"
        ).map_err(failed)?;
        tx.commit().map_err(invalid)
    })();
    let _ = db.execute("DETACH DATABASE archive", []);
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{
            ProjectInput,
            grades::{CourseInput, GradeInput, Target},
        },
        storage::{
            attachments, create_project, get_project, grades,
            workspace::{self, MemberKind},
        },
    };

    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("synapse-backup-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn store(&self, folder: &str) -> Store {
            Store::new(self.0.join(folder).join("synapse.sqlite3"))
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn project(store: &Store, name: &str) -> Uuid {
        store
            .access(|db| {
                create_project(
                    db,
                    ProjectInput {
                        name: name.to_owned(),
                        description: String::new(),
                        repository_url: None,
                        accent: None,
                    },
                )
            })
            .unwrap()
            .id
            .parse()
            .unwrap()
    }

    #[test]
    fn round_trip_replaces_data_and_preserves_attachments_and_organization() {
        let temp = Temp::new();
        let source = temp.store("source");
        let project_id = project(&source, "Projet de session");
        let course = source
            .access(|db| {
                let course = grades::save_course(
                    db,
                    None,
                    CourseInput {
                        name: "Analyse".into(),
                        pass_threshold: Some(6000),
                    },
                )?;
                let course_id = course.id.parse().unwrap();
                grades::save_grade_with_assessment(
                    db,
                    course_id,
                    None,
                    GradeInput {
                        points: None,
                        name: "Examen".into(),
                        date: Some("2027-02-15".into()),
                        score: Some(9000),
                        weight: 3000,
                        target: Some(Target::Project(project_id)),
                    },
                    Some(serde_json::from_value(serde_json::json!({
                        "action": "set",
                        "assessment": { "kind": "exam", "startTime": "14:00", "timeZone": "America/Toronto", "reminderHours": 24 }
                    })).unwrap()),
                )?;
                workspace::save_session(db, None, "Hiver 2027".into(), true)?;
                let session = workspace::sessions(db)?.sessions[0].id.parse().unwrap();
                workspace::assign(db, MemberKind::Project, project_id, Some(session))?;
                workspace::assign(db, MemberKind::Course, course_id, Some(session))?;
                super::super::meetings::save(
                    db,
                    course_id,
                    None,
                    serde_json::from_value(serde_json::json!({
                        "startDate": "2027-02-20",
                        "endDate": "2027-02-20",
                        "startTime": "09:00",
                        "endTime": "10:00",
                        "timeZone": "America/Toronto",
                        "intervalWeeks": 0,
                        "weekdays": []
                    }))
                    .unwrap(),
                )?;
                let meetings = serde_json::to_value(super::super::meetings::list(db, course_id)?).unwrap();
                let meeting = meetings[0]["id"].as_str().unwrap().parse().unwrap();
                super::super::meetings::change_exception(
                    db, course_id, meeting, "2027-02-20".parse().unwrap(), super::super::meetings::ExceptionChange::Move {
                        slot: super::super::meetings::MeetingSlot {
                            date: "2027-02-21".parse().unwrap(), start_time: "15:00".into(), end_time: "16:00".into(),
                        },
                    },
                )?;
                super::super::meetings::change_selection(
                    db,
                    super::super::meetings::SelectionChange::Course {
                        course_id,
                        visible: false,
                    },
                )?;
                let filters = serde_json::from_value(serde_json::json!({
                    "kind": "filters",
                    "sessionId": session,
                    "projectId": project_id,
                })).unwrap();
                super::super::meetings::change_selection(db, filters)?;
                let view = serde_json::from_value(serde_json::json!({ "kind": "view", "view": "week" })).unwrap();
                super::super::meetings::change_selection(db, view)?;
                Ok(course_id)
            })
            .unwrap();
        let document_path = temp.0.join("Notes.txt");
        fs::write(&document_path, "Contenu préservé").unwrap();
        let doc = attachments::import(&source, project_id, &document_path).unwrap();
        let archive = temp.0.join("archive.synapsebackup");
        export(&source, &archive).unwrap();

        let destination = temp.store("destination");
        let old_project = project(&destination, "Ancien projet");
        let preview = stage(&destination, &archive).unwrap();
        assert_eq!(
            (
                preview.projects,
                preview.courses,
                preview.grades,
                preview.attachments
            ),
            (1, 1, 1, 1)
        );
        restore(&destination, preview.token).unwrap();
        destination
            .access(|db| {
                assert!(get_project(db, old_project).is_err());
                let detail = grades::get(db, course)?;
                assert_eq!(
                    detail.grades[0].link.as_ref().unwrap().id,
                    project_id.to_string()
                );
                assert_eq!(detail.grades[0].date.as_deref(), Some("2027-02-15"));
                assert_eq!(
                    detail.grades[0]
                        .assessment
                        .as_ref()
                        .unwrap()
                        .start_time
                        .as_deref(),
                    Some("14:00")
                );
                let session = &workspace::sessions(db)?.sessions[0];
                assert!(session.archived);
                let meetings =
                    serde_json::to_value(super::super::meetings::list(db, course)?).unwrap();
                assert_eq!(meetings[0]["format"], "in_person");
                assert_eq!(meetings[0]["startDate"], "2027-02-20");
                assert_eq!(meetings[0]["exceptions"][0]["date"], "2027-02-21");
                let selection =
                    serde_json::to_value(super::super::meetings::selection(db)?).unwrap();
                assert_eq!(selection["showAll"], false);
                assert_eq!(selection["hidden"][0], course.to_string());
                assert_eq!(selection["view"], "week");
                assert_eq!(selection["sessionId"], session.id);
                assert_eq!(selection["projectId"], project_id.to_string());
                Ok(())
            })
            .unwrap();
        let attachment =
            attachments::path_for_open(&destination, project_id, doc.summary.id.parse().unwrap())
                .unwrap();
        assert_eq!(fs::read_to_string(attachment).unwrap(), "Contenu préservé");
        assert!(
            fs::read_dir(directory(&destination).unwrap())
                .unwrap()
                .flatten()
                .any(|entry| entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("avant-restauration"))
        );
    }

    #[test]
    fn rejects_invalid_archive_and_rolls_back_replacement() {
        let temp = Temp::new();
        let store = temp.store("workspace");
        let project_id = project(&store, "Projet conservé");
        let archive = temp.0.join("source.synapsebackup");
        export(&store, &archive).unwrap();
        let bad = Connection::open(&archive).unwrap();
        bad.pragma_update(None, "foreign_keys", false).unwrap();
        bad.execute(
            "UPDATE projects SET session_id=?1",
            [Uuid::new_v4().to_string()],
        )
        .unwrap();
        drop(bad);
        let preview = stage(&store, &archive).unwrap();
        assert!(restore(&store, preview.token).is_err());
        assert_eq!(
            store.access(|db| get_project(db, project_id)).unwrap().name,
            "Projet conservé"
        );
        let bogus = temp.0.join("invalid.synapsebackup");
        fs::write(&bogus, b"invalide").unwrap();
        assert!(matches!(
            stage(&store, &bogus),
            Err(AppError::BackupInvalid)
        ));
    }
    #[test]
    fn restores_archives_exported_at_schema_nine() {
        let temp = Temp::new();
        let archive = temp.0.join("v9.nexusbackup");
        let db = Connection::open(&archive).unwrap();
        db.execute_batch(&super::super::MIGRATIONS[..9].join("\n"))
            .unwrap();
        db.pragma_update(None, "user_version", 9).unwrap();
        let id = Uuid::new_v4();
        db.execute(
            "INSERT INTO projects(id,name,description) VALUES(?1,'Archives','')",
            [id.to_string()],
        )
        .unwrap();
        drop(db);
        write_archive(&archive, &temp.0).unwrap();
        let destination = temp.store("destination");
        let preview = stage(&destination, &archive).unwrap();
        restore(&destination, preview.token).unwrap();
        assert_eq!(
            destination.access(|db| get_project(db, id)).unwrap().name,
            "Archives"
        );
    }

    #[test]
    fn restores_previous_calendar_selection_with_default_view_and_filters() {
        let temp = Temp::new();
        let archive = temp.0.join("v13.synapsebackup");
        let db = Connection::open(&archive).unwrap();
        db.execute_batch(&super::super::MIGRATIONS[..13].join("\n"))
            .unwrap();
        db.pragma_update(None, "user_version", 13).unwrap();
        db.execute(
            "INSERT INTO calendar_settings (id,show_all_courses) VALUES (1,0)",
            [],
        )
        .unwrap();
        drop(db);
        write_archive(&archive, &temp.0).unwrap();
        let destination = temp.store("destination");
        let preview = stage(&destination, &archive).unwrap();
        restore(&destination, preview.token).unwrap();
        let selection = destination
            .access(super::super::meetings::selection)
            .unwrap();
        assert_eq!(
            serde_json::to_value(selection).unwrap(),
            serde_json::json!({
                "showAll": false, "hidden": [], "view": "month", "sessionId": null, "projectId": null,
            })
        );
    }
}
