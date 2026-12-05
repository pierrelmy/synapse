use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{documents, storage_error};
use crate::domain::{AppError, documents::DocumentInput};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    Project,
    Task,
    Document,
}

impl ItemKind {
    fn name(self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Task => "task",
            Self::Document => "document",
        }
    }
}

fn invalid(field: &'static str, message: &'static str) -> AppError {
    AppError::Validation { field, message }
}

#[derive(Serialize)]
pub struct Capture {
    id: String,
    title: String,
    kind: String,
    due: Option<String>,
}

pub fn inbox(db: &Connection) -> Result<Vec<Capture>, AppError> {
    read(
        db,
        "SELECT id,title,kind,due FROM inbox_items ORDER BY created_at DESC,id",
        [],
        |r| {
            Ok(Capture {
                id: r.get(0)?,
                title: r.get(1)?,
                kind: r.get(2)?,
                due: r.get(3)?,
            })
        },
    )
}

pub fn capture(
    db: &Connection,
    kind: &str,
    title: &str,
    due: Option<String>,
) -> Result<(), AppError> {
    let title = title.trim();
    if !(1..=160).contains(&title.chars().count())
        || title.chars().any(char::is_control)
        || !matches!(kind, "task" | "idea")
    {
        return Err(invalid("title", "Saisis un titre de 1 à 160 caractères."));
    }
    if let Some(date) = &due {
        crate::domain::planning::validate_date(date, "due")?;
    }
    db.execute(
        "INSERT INTO inbox_items(id,title,kind,due) VALUES(?1,?2,?3,?4)",
        params![Uuid::new_v4().to_string(), title, kind, due],
    )
    .map_err(storage_error)?;
    Ok(())
}

pub fn file_capture(
    db: &Connection,
    id: Uuid,
    project: Option<Uuid>,
) -> Result<Option<String>, AppError> {
    let tx = immediate(db)?;
    let item = tx
        .query_row(
            "SELECT id,title,kind,due FROM inbox_items WHERE id=?1",
            [id.to_string()],
            |r| {
                Ok(Capture {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    kind: r.get(2)?,
                    due: r.get(3)?,
                })
            },
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::WorkspaceMissing)?;
    let path = if let Some(project) = project {
        super::get_project(&tx, project)?;
        let item_id = Uuid::new_v4().to_string();
        let section = if item.kind == "task" || item.due.is_some() {
            tx.execute(
                "INSERT INTO tasks(id,project_id,title,status,due_date) VALUES(?1,?2,?3,'todo',?4)",
                params![item_id, project.to_string(), item.title, item.due],
            )
            .map_err(storage_error)?;
            "taches"
        } else {
            tx.execute("INSERT INTO documents(id,project_id,title,kind,markdown,state) VALUES(?1,?2,?3,'note','','ready')",
                params![item_id,project.to_string(),item.title]).map_err(storage_error)?;
            "documents"
        };
        Some(format!("/projets/{project}/{section}/{item_id}"))
    } else {
        None
    };
    tx.execute("DELETE FROM inbox_items WHERE id=?1", [item.id])
        .map_err(storage_error)?;
    tx.commit().map_err(storage_error)?;
    Ok(path)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
    id: String,
    kind: String,
    title: String,
    deleted_at: String,
}

pub fn trash(db: &Connection) -> Result<Vec<TrashItem>, AppError> {
    read(db, "SELECT id,'project',name,trashed_at FROM projects WHERE trashed_at IS NOT NULL
        UNION ALL SELECT id,'task',title,trashed_at FROM tasks WHERE trashed_at IS NOT NULL
        UNION ALL SELECT id,'document',title,trashed_at FROM documents WHERE trashed_at IS NOT NULL ORDER BY 4 DESC",
        [], |r| Ok(TrashItem {id:r.get(0)?,kind:r.get(1)?,title:r.get(2)?,deleted_at:r.get(3)?}))
}

pub fn set_trash(db: &Connection, kind: ItemKind, id: Uuid, deleted: bool) -> Result<(), AppError> {
    let table = match kind {
        ItemKind::Project => "projects",
        ItemKind::Task => "tasks",
        ItemKind::Document => "documents",
    };
    let changed = db.execute(&format!("UPDATE {table} SET trashed_at=CASE WHEN ?2 THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END WHERE id=?1"),
        params![id.to_string(),deleted]).map_err(storage_error)?;
    if changed == 0 {
        return Err(AppError::WorkspaceMissing);
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dependency {
    task_id: String,
    prerequisite_id: String,
}

pub fn dependencies(db: &Connection, project: Uuid) -> Result<Vec<Dependency>, AppError> {
    read(
        db,
        "SELECT d.task_id,d.prerequisite_id FROM task_dependencies d
        JOIN active_tasks t ON t.id=d.task_id JOIN active_tasks p ON p.id=d.prerequisite_id
        WHERE d.project_id=?1",
        [project.to_string()],
        |r| {
            Ok(Dependency {
                task_id: r.get(0)?,
                prerequisite_id: r.get(1)?,
            })
        },
    )
}

pub fn set_dependency(
    db: &Connection,
    project: Uuid,
    task: Uuid,
    prerequisite: Uuid,
    enabled: bool,
) -> Result<(), AppError> {
    let tx = immediate(db)?;
    let (project, task, prerequisite) = (
        project.to_string(),
        task.to_string(),
        prerequisite.to_string(),
    );
    if enabled {
        let valid = tx.query_row("WITH RECURSIVE chain(id) AS (
            SELECT ?3 UNION SELECT d.prerequisite_id FROM task_dependencies d JOIN chain c ON d.task_id=c.id WHERE d.project_id=?1)
            SELECT NOT EXISTS(SELECT 1 FROM chain WHERE id=?2)
               AND (SELECT count(*) FROM active_tasks WHERE project_id=?1 AND id IN (?2,?3))=2",
            params![project,task,prerequisite], |r|r.get::<_,bool>(0)).map_err(storage_error)?;
        if !valid {
            return Err(invalid(
                "dependency",
                "Choisis une autre tâche du projet. Une dépendance ne peut pas créer de cycle.",
            ));
        }
        tx.execute("INSERT OR IGNORE INTO task_dependencies(project_id,task_id,prerequisite_id) VALUES (?1,?2,?3)",
            params![project,task,prerequisite]).map_err(storage_error)?;
    } else {
        tx.execute("DELETE FROM task_dependencies WHERE project_id=?1 AND task_id=?2 AND prerequisite_id=?3",
            params![project,task,prerequisite]).map_err(storage_error)?;
    }
    tx.commit().map_err(storage_error)
}

#[derive(Serialize, Deserialize)]
pub struct Letter {
    pub label: String,
    pub threshold: u32,
}

pub fn letters(db: &Connection, course: Uuid) -> Result<Vec<Letter>, AppError> {
    read(
        db,
        "SELECT label,threshold FROM course_letters WHERE course_id=?1 ORDER BY threshold DESC",
        [course.to_string()],
        |r| {
            Ok(Letter {
                label: r.get(0)?,
                threshold: r.get(1)?,
            })
        },
    )
}

pub fn save_letters(db: &Connection, course: Uuid, values: Vec<Letter>) -> Result<(), AppError> {
    use std::collections::HashSet;
    let mut names = HashSet::new();
    let mut thresholds = HashSet::new();
    if values.len() > 20 {
        return Err(invalid("letters", "Un barème accepte jusqu’à 20 seuils."));
    }
    let tx = immediate(db)?;
    tx.execute(
        "DELETE FROM course_letters WHERE course_id=?1",
        [course.to_string()],
    )
    .map_err(storage_error)?;
    for Letter { label, threshold } in values {
        let label = label.trim().to_uppercase();
        if !(1..=8).contains(&label.chars().count())
            || label.chars().any(char::is_control)
            || threshold > 10_000
            || !names.insert(label.clone())
            || !thresholds.insert(threshold)
        {
            return Err(invalid(
                "letters",
                "Les lettres et leurs seuils de 0 à 100 % doivent être uniques.",
            ));
        }
        tx.execute(
            "INSERT INTO course_letters(course_id,label,threshold) VALUES(?1,?2,?3)",
            params![course.to_string(), label, threshold],
        )
        .map_err(storage_error)?;
    }
    tx.commit().map_err(storage_error)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    id: i64,
    recorded_at: String,
    snapshot: serde_json::Value,
}

pub fn history(db: &Connection, kind: ItemKind, id: Uuid) -> Result<Vec<Version>, AppError> {
    let rows = read(
        db,
        "SELECT id,recorded_at,snapshot FROM item_history WHERE kind=?1 AND subject=?2 ORDER BY id DESC LIMIT 100",
        params![kind.name(), id.to_string()],
        |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        },
    )?;
    rows.into_iter()
        .map(|(id, recorded_at, snapshot)| {
            Ok(Version {
                id,
                recorded_at,
                snapshot: serde_json::from_str(&snapshot).map_err(|_| AppError::Storage)?,
            })
        })
        .collect()
}

pub fn restore_version(
    db: &Connection,
    kind: ItemKind,
    id: Uuid,
    version: i64,
) -> Result<(), AppError> {
    let raw = db
        .query_row(
            "SELECT snapshot FROM item_history WHERE kind=?1 AND subject=?2 AND id=?3",
            params![kind.name(), id.to_string(), version],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::WorkspaceMissing)?;
    match kind {
        ItemKind::Project => {
            let object: serde_json::Value = decode(&raw)?;
            let description = object["description"].as_str().ok_or(AppError::Storage)?;
            super::get_project(db, id)?;
            db.execute("UPDATE projects SET description=?2, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1",
                params![id.to_string(),description]).map_err(storage_error)?;
        }
        ItemKind::Document => {
            let project = owner(
                db,
                "SELECT project_id FROM active_documents WHERE id=?1 AND kind='note'",
                id,
            )?;
            let input: DocumentInput = decode(&raw)?;
            documents::update(db, project, id, input.validate()?)?;
        }
        ItemKind::Task => return Err(AppError::WorkspaceMissing),
    }
    Ok(())
}

fn owner(db: &Connection, sql: &str, id: Uuid) -> Result<Uuid, AppError> {
    let value = db
        .query_row(sql, [id.to_string()], |r| r.get::<_, String>(0))
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::WorkspaceMissing)?;
    value.parse().map_err(|_| AppError::Storage)
}

fn decode<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, AppError> {
    serde_json::from_str(raw).map_err(|_| AppError::Storage)
}

fn immediate(db: &Connection) -> Result<Transaction<'_>, AppError> {
    Transaction::new_unchecked(db, TransactionBehavior::Immediate).map_err(storage_error)
}

fn read<T>(
    db: &Connection,
    sql: &str,
    args: impl rusqlite::Params,
    row: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, AppError> {
    let mut statement = db.prepare(sql).map_err(storage_error)?;
    statement
        .query_map(args, row)
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{
            ProjectInput,
            grades::CourseInput,
            planning::{Status, TaskInput},
        },
        storage::{create_project, get_project, grades, initialize, planning, workspace},
    };

    fn project(db: &Connection, name: &str) -> Uuid {
        create_project(
            db,
            ProjectInput {
                name: name.into(),
                description: "Version initiale".into(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap()
    }
    fn task(db: &Connection, project: Uuid, title: &str, parent_id: Option<Uuid>) -> Uuid {
        planning::save_task(
            db,
            project,
            None,
            TaskInput {
                title: title.into(),
                status: Status::Todo,
                parent_id,
                milestone_id: None,
                start_date: None,
                due_date: Some("2027-02-10".into()),
            },
        )
        .unwrap()
        .parse()
        .unwrap()
    }

    #[test]
    fn filed_capture_is_atomic_and_moves_to_the_right_project_section() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        capture(&db, "task", "  Réviser  ", Some("2027-02-10".into())).unwrap();
        let id = inbox(&db).unwrap()[0].id.parse().unwrap();
        assert!(file_capture(&db, id, Some(Uuid::new_v4())).is_err());
        assert_eq!(inbox(&db).unwrap().len(), 1);
        let target = project(&db, "Cours");
        assert!(
            file_capture(&db, id, Some(target))
                .unwrap()
                .unwrap()
                .contains("/taches/")
        );
        assert!(inbox(&db).unwrap().is_empty());
        assert_eq!(
            planning::get(&db, target).unwrap().tasks[0]
                .due_date
                .as_deref(),
            Some("2027-02-10")
        );
        capture(&db, "idea", "Maquette", None).unwrap();
        let id = inbox(&db).unwrap()[0].id.parse().unwrap();
        assert!(
            file_capture(&db, id, Some(target))
                .unwrap()
                .unwrap()
                .contains("/documents/")
        );
        assert_eq!(documents::list(&db, target).unwrap()[0].title, "Maquette");
    }

    #[test]
    fn dependency_cycle_and_cross_project_relations_are_rejected() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let p = project(&db, "Projet");
        let a = task(&db, p, "A", None);
        let b = task(&db, p, "B", None);
        let c = task(&db, p, "C", None);
        let other = task(&db, project(&db, "Autre"), "D", None);
        set_dependency(&db, p, a, b, true).unwrap();
        set_dependency(&db, p, b, c, true).unwrap();
        assert!(set_dependency(&db, p, c, a, true).is_err());
        assert!(set_dependency(&db, p, a, other, true).is_err());
        let count = |id: Uuid| {
            workspace::deadlines(&db)
                .unwrap()
                .into_iter()
                .find(|entry| entry.id == id.to_string())
                .unwrap()
                .blocked_by
        };
        assert_eq!(count(a), 1);
        planning::set_status(&db, p, b, Status::Done, false).unwrap();
        assert_eq!(count(a), 0);
        set_dependency(&db, p, b, c, false).unwrap();
        assert_eq!(dependencies(&db, p).unwrap().len(), 1);
    }

    #[test]
    fn trash_roundtrip_preserves_hierarchy_and_related_documents() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let p = project(&db, "Projet");
        let parent = task(&db, p, "Parent", None);
        let child = task(&db, p, "Enfant", Some(parent));
        let doc = documents::create_note(
            &db,
            p,
            DocumentInput {
                title: "Document".into(),
                tags: vec!["Cours".into()],
                markdown: Some("Texte".into()),
            },
        )
        .unwrap();
        let doc_id: Uuid = doc.summary.id.parse().unwrap();
        set_dependency(&db, p, child, parent, true).unwrap();
        set_trash(&db, ItemKind::Task, parent, true).unwrap();
        assert!(planning::get(&db, p).unwrap().tasks.is_empty());
        set_trash(&db, ItemKind::Task, parent, false).unwrap();
        assert_eq!(planning::get(&db, p).unwrap().tasks.len(), 2);
        assert_eq!(dependencies(&db, p).unwrap().len(), 1);
        set_trash(&db, ItemKind::Document, doc_id, true).unwrap();
        assert!(documents::list(&db, p).unwrap().is_empty());
        set_trash(&db, ItemKind::Document, doc_id, false).unwrap();
        set_trash(&db, ItemKind::Project, p, true).unwrap();
        assert!(get_project(&db, p).is_err());
        assert!(workspace::deadlines(&db).unwrap().is_empty());
        assert!(workspace::search(&db, "Document").unwrap().is_empty());
        set_trash(&db, ItemKind::Project, p, false).unwrap();
        assert_eq!(
            documents::get(&db, p, doc_id).unwrap().summary.tags,
            ["Cours"]
        );
    }

    #[test]
    fn history_restores_descriptions_and_document_tags() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let p = project(&db, "Projet");
        db.execute(
            "UPDATE projects SET description='Version 2' WHERE id=?1",
            [p.to_string()],
        )
        .unwrap();
        let version = history(&db, ItemKind::Project, p).unwrap()[0].id;
        restore_version(&db, ItemKind::Project, p, version).unwrap();
        assert_eq!(get_project(&db, p).unwrap().description, "Version initiale");
        let doc = documents::create_note(
            &db,
            p,
            DocumentInput {
                title: "Note".into(),
                tags: vec!["premier".into()],
                markdown: Some("original".into()),
            },
        )
        .unwrap();
        let id = doc.summary.id.parse().unwrap();
        documents::update(
            &db,
            p,
            id,
            DocumentInput {
                title: "Modifiée".into(),
                tags: vec!["second".into()],
                markdown: Some("modifié".into()),
            },
        )
        .unwrap();
        restore_version(
            &db,
            ItemKind::Document,
            id,
            history(&db, ItemKind::Document, id).unwrap()[0].id,
        )
        .unwrap();
        let saved = documents::get(&db, p, id).unwrap();
        assert_eq!(saved.markdown.as_deref(), Some("original"));
        assert_eq!(saved.summary.tags, ["premier"]);
    }

    #[test]
    fn saves_and_validates_letter_scales() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let course: Uuid = grades::save_course(
            &db,
            None,
            CourseInput {
                name: "Analyse".into(),
                pass_threshold: Some(6000),
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        save_letters(
            &db,
            course,
            vec![
                Letter {
                    label: " B ".into(),
                    threshold: 8000,
                },
                Letter {
                    label: "A".into(),
                    threshold: 9000,
                },
            ],
        )
        .unwrap();
        assert_eq!(letters(&db, course).unwrap()[0].label, "A");
        assert!(
            save_letters(
                &db,
                course,
                vec![
                    Letter {
                        label: "B".into(),
                        threshold: 8000
                    },
                    Letter {
                        label: "b".into(),
                        threshold: 9000
                    }
                ]
            )
            .is_err()
        );
        assert_eq!(letters(&db, course).unwrap().len(), 2);
    }
}
