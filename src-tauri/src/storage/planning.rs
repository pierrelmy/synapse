use rusqlite::{Connection, Row, Transaction, TransactionBehavior, params};
use uuid::Uuid;

use super::{get_project, storage_error};
use crate::domain::{
    AppError,
    planning::{Milestone, MilestoneInput, Planning, Status, Task, TaskInput, resolve_due_date},
};

fn read_status(row: &Row<'_>, index: usize) -> rusqlite::Result<Status> {
    Status::from_str(row.get_ref(index)?.as_str().map_err(|_| {
        rusqlite::Error::InvalidColumnType(index, "status".into(), rusqlite::types::Type::Text)
    })?)
    .ok_or(rusqlite::Error::InvalidQuery)
}

fn tasks(connection: &Connection, project: Uuid) -> rusqlite::Result<Vec<Task>> {
    let mut statement = connection.prepare(
        "SELECT t.id, t.title, t.status, t.parent_id, t.milestone_id, t.due_date, m.due_date, t.start_date
         FROM active_tasks t LEFT JOIN milestones m ON t.project_id = m.project_id AND t.milestone_id = m.id
         WHERE t.project_id = ?1 ORDER BY t.title COLLATE NOCASE, t.id",
    )?;
    let rows = statement.query_map([project.to_string()], |row| {
        let due_date = row.get(5)?;
        let (effective_due_date, due_source) = resolve_due_date(&due_date, row.get(6)?);
        Ok(Task {
            id: row.get(0)?,
            title: row.get(1)?,
            status: read_status(row, 2)?,
            parent_id: row.get(3)?,
            milestone_id: row.get(4)?,
            start_date: row.get(7)?,
            due_date,
            effective_due_date,
            due_source,
        })
    })?;
    rows.collect()
}

fn milestones(connection: &Connection, project: Uuid) -> rusqlite::Result<Vec<Milestone>> {
    let mut statement = connection.prepare(
        "SELECT m.id, m.title, m.status, m.due_date, count(t.id),
                count(CASE WHEN t.status = 'done' THEN 1 END)
         FROM milestones m LEFT JOIN active_tasks t
           ON m.project_id = t.project_id AND m.id = t.milestone_id
         WHERE m.project_id = ?1 GROUP BY m.id
         ORDER BY m.due_date, m.title COLLATE NOCASE, m.id",
    )?;
    let rows = statement.query_map([project.to_string()], |row| {
        Ok(Milestone {
            id: row.get(0)?,
            title: row.get(1)?,
            status: read_status(row, 2)?,
            due_date: row.get(3)?,
            task_count: row.get(4)?,
            completed_count: row.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn get(connection: &Connection, project: Uuid) -> Result<Planning, AppError> {
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    get_project(&transaction, project)?;
    let planning = Planning {
        tasks: tasks(&transaction, project).map_err(storage_error)?,
        milestones: milestones(&transaction, project).map_err(storage_error)?,
    };
    transaction.commit().map_err(storage_error)?;
    Ok(planning)
}

fn validate_milestone(
    connection: &Connection,
    project: &str,
    milestone: Option<&str>,
) -> Result<(), AppError> {
    if let Some(milestone) = milestone {
        let exists: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM milestones WHERE project_id = ?1 AND id = ?2)",
                params![project, milestone],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if !exists {
            return Err(AppError::Validation {
                field: "milestoneId",
                message: "Choisis un jalon de ce projet.",
            });
        }
    }
    Ok(())
}

pub(super) fn validate_parent(
    connection: &Connection,
    project: &str,
    parent: Option<&str>,
    id: &str,
) -> Result<(), AppError> {
    let Some(parent) = parent else {
        return Ok(());
    };
    let (found, cycle): (bool, bool) = connection
        .query_row(
            "WITH RECURSIVE lineage(id, parent_id) AS (
           SELECT id, parent_id FROM tasks WHERE project_id = ?1 AND id = ?2
           UNION
           SELECT t.id, t.parent_id FROM tasks t JOIN lineage ON t.id = lineage.parent_id
           WHERE t.project_id = ?1
         )
         SELECT EXISTS(SELECT 1 FROM lineage), EXISTS(SELECT 1 FROM lineage WHERE id = ?3)",
            params![project, parent, id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(storage_error)?;
    if !found || cycle {
        return Err(AppError::Validation {
            field: "parentId",
            message: "Choisis une tâche parente de ce projet en dehors de cette branche.",
        });
    }
    Ok(())
}

pub fn save_task(
    connection: &Connection,
    project: Uuid,
    id: Option<Uuid>,
    input: TaskInput,
) -> Result<String, AppError> {
    let transaction = Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
        .map_err(storage_error)?;
    get_project(&transaction, project)?;
    let project = project.to_string();
    let task_id = id.unwrap_or_else(Uuid::new_v4).to_string();
    let parent = input.parent_id.map(|id| id.to_string());
    let milestone = input.milestone_id.map(|id| id.to_string());
    validate_parent(&transaction, &project, parent.as_deref(), &task_id)?;
    validate_milestone(&transaction, &project, milestone.as_deref())?;
    let statement = if id.is_some() {
        "UPDATE tasks SET title = ?3, status = ?4, parent_id = ?5, milestone_id = ?6, due_date = ?7, start_date = ?8
         WHERE project_id = ?1 AND id = ?2"
    } else {
        "INSERT INTO tasks (project_id, id, title, status, parent_id, milestone_id, due_date, start_date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"
    };
    changed(transaction.execute(
        statement,
        params![
            project,
            task_id,
            input.title,
            input.status.as_str(),
            parent,
            milestone,
            input.due_date,
            input.start_date
        ],
    ))?;
    transaction.commit().map_err(storage_error)?;
    Ok(task_id)
}

pub fn save_milestone(
    connection: &Connection,
    project: Uuid,
    id: Option<Uuid>,
    input: MilestoneInput,
) -> Result<String, AppError> {
    let transaction = Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
        .map_err(storage_error)?;
    get_project(&transaction, project)?;
    let milestone_id = id.unwrap_or_else(Uuid::new_v4).to_string();
    let statement = if id.is_some() {
        "UPDATE milestones SET title = ?3, status = ?4, due_date = ?5 WHERE project_id = ?1 AND id = ?2"
    } else {
        "INSERT INTO milestones (project_id, id, title, status, due_date) VALUES (?1, ?2, ?3, ?4, ?5)"
    };
    changed(transaction.execute(
        statement,
        params![
            project.to_string(),
            milestone_id,
            input.title,
            input.status.as_str(),
            input.due_date
        ],
    ))?;
    transaction.commit().map_err(storage_error)?;
    Ok(milestone_id)
}

pub fn set_task_milestone(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
    milestone: Option<Uuid>,
) -> Result<(), AppError> {
    let transaction = Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
        .map_err(storage_error)?;
    let project = project.to_string();
    let milestone = milestone.map(|id| id.to_string());
    validate_milestone(&transaction, &project, milestone.as_deref())?;
    changed(transaction.execute(
        "UPDATE tasks SET milestone_id = ?3 WHERE project_id = ?1 AND id = ?2",
        params![project, id.to_string(), milestone],
    ))?;
    transaction.commit().map_err(storage_error)
}

pub fn set_status(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
    status: Status,
    milestone: bool,
) -> Result<(), AppError> {
    let statement = if milestone {
        "UPDATE milestones SET status = ?3 WHERE project_id = ?1 AND id = ?2"
    } else {
        "UPDATE tasks SET status = ?3 WHERE project_id = ?1 AND id = ?2"
    };
    changed(connection.execute(
        statement,
        params![project.to_string(), id.to_string(), status.as_str()],
    ))
}

fn changed(result: rusqlite::Result<usize>) -> Result<(), AppError> {
    if result.map_err(storage_error)? == 0 {
        return Err(AppError::PlanningMissing);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{ProjectInput, planning::DueSource},
        storage::{create_project, initialize},
    };

    fn project(connection: &Connection, name: &str) -> Uuid {
        let project = create_project(
            connection,
            ProjectInput {
                name: name.into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap();
        Uuid::parse_str(&project.id).unwrap()
    }

    fn task(
        title: &str,
        parent: Option<Uuid>,
        milestone: Option<Uuid>,
        date: Option<&str>,
    ) -> TaskInput {
        TaskInput {
            title: title.into(),
            status: Status::Todo,
            parent_id: parent,
            milestone_id: milestone,
            start_date: None,
            due_date: date.map(str::to_owned),
        }
    }

    #[test]
    fn moving_and_detaching_a_milestone_only_changes_inherited_dates() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize(&mut connection).unwrap();
        let project = project(&connection, "Travail de session");
        let milestone_input = |date: &str| MilestoneInput {
            title: "Remise".into(),
            status: Status::Todo,
            due_date: date.into(),
        };
        let milestone = Uuid::parse_str(
            &save_milestone(&connection, project, None, milestone_input("2027-02-14")).unwrap(),
        )
        .unwrap();
        let inherited = save_task(
            &connection,
            project,
            None,
            task("Brouillon", None, None, None),
        )
        .unwrap();
        let manual = save_task(
            &connection,
            project,
            None,
            task("Relire", None, Some(milestone), Some("2027-02-12")),
        )
        .unwrap();
        let inherited_id = Uuid::parse_str(&inherited).unwrap();
        set_task_milestone(&connection, project, inherited_id, Some(milestone)).unwrap();

        let initial = get(&connection, project).unwrap();
        let initial_task = initial
            .tasks
            .iter()
            .find(|task| task.id == inherited)
            .unwrap();
        assert_eq!(
            initial_task.effective_due_date.as_deref(),
            Some("2027-02-14")
        );
        assert_eq!(initial_task.due_source, Some(DueSource::Milestone));
        assert_eq!(initial.milestones[0].task_count, 2);
        assert_eq!(initial.milestones[0].completed_count, 0);

        save_milestone(
            &connection,
            project,
            Some(milestone),
            milestone_input("2027-03-04"),
        )
        .unwrap();
        set_status(&connection, project, inherited_id, Status::Done, false).unwrap();
        set_status(&connection, project, milestone, Status::InProgress, true).unwrap();
        let updated = get(&connection, project).unwrap();
        assert_eq!(updated.milestones[0].status, Status::InProgress);
        assert_eq!(updated.milestones[0].completed_count, 1);
        let inherited_task = updated
            .tasks
            .iter()
            .find(|task| task.id == inherited)
            .unwrap();
        assert_eq!(
            inherited_task.effective_due_date.as_deref(),
            Some("2027-03-04")
        );
        let manual_task = updated.tasks.iter().find(|task| task.id == manual).unwrap();
        assert_eq!(
            manual_task.effective_due_date.as_deref(),
            Some("2027-02-12")
        );
        assert_eq!(manual_task.due_source, Some(DueSource::Manual));

        set_task_milestone(&connection, project, inherited_id, None).unwrap();
        let detached = get(&connection, project).unwrap();
        assert!(
            detached
                .tasks
                .iter()
                .find(|task| task.id == inherited)
                .unwrap()
                .effective_due_date
                .is_none()
        );
        assert_eq!(detached.milestones[0].task_count, 1);
        assert_eq!(detached.milestones[0].completed_count, 0);
    }

    #[test]
    fn task_start_survives_a_milestone_moving_before_it() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize(&mut connection).unwrap();
        let project = project(&connection, "Chronologie");
        let input = |date: &str| MilestoneInput {
            title: "Remise".into(),
            status: Status::Todo,
            due_date: date.into(),
        };
        let milestone = Uuid::parse_str(
            &save_milestone(&connection, project, None, input("2027-02-14")).unwrap(),
        )
        .unwrap();
        let mut timed = task("Rédiger", None, Some(milestone), None);
        timed.start_date = Some("2027-02-10".into());
        save_task(&connection, project, None, timed.validate().unwrap()).unwrap();
        save_milestone(&connection, project, Some(milestone), input("2027-02-07")).unwrap();
        let planning = get(&connection, project).unwrap();
        let saved = &planning.tasks[0];
        assert_eq!(saved.start_date.as_deref(), Some("2027-02-10"));
        assert_eq!(saved.effective_due_date.as_deref(), Some("2027-02-07"));
        assert_eq!(saved.due_source, Some(DueSource::Milestone));

        let mut invalid = task("Date inversée", None, None, Some("2027-02-07"));
        invalid.start_date = Some("2027-02-10".into());
        assert!(matches!(
            invalid.validate(),
            Err(AppError::Validation {
                field: "dueDate",
                ..
            })
        ));
    }

    #[test]
    fn rejects_cycles_and_relations_between_projects() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize(&mut connection).unwrap();
        let first = project(&connection, "Premier");
        let second = project(&connection, "Second");
        let parent = Uuid::parse_str(
            &save_task(&connection, first, None, task("Parent", None, None, None)).unwrap(),
        )
        .unwrap();
        let child = Uuid::parse_str(
            &save_task(
                &connection,
                first,
                None,
                task("Enfant", Some(parent), None, None),
            )
            .unwrap(),
        )
        .unwrap();
        let grandchild = Uuid::parse_str(
            &save_task(
                &connection,
                first,
                None,
                task("Petit-enfant", Some(child), None, None),
            )
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            save_task(
                &connection,
                first,
                Some(parent),
                task("Parent", Some(grandchild), None, None)
            ),
            Err(AppError::Validation {
                field: "parentId",
                ..
            })
        ));
        assert!(matches!(
            save_task(
                &connection,
                second,
                None,
                task("Enfant", Some(parent), None, None)
            ),
            Err(AppError::Validation {
                field: "parentId",
                ..
            })
        ));
        let other_milestone = Uuid::parse_str(
            &save_milestone(
                &connection,
                second,
                None,
                MilestoneInput {
                    title: "Second".into(),
                    status: Status::Todo,
                    due_date: "2027-03-14".into(),
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            set_task_milestone(&connection, first, child, Some(other_milestone)),
            Err(AppError::Validation {
                field: "milestoneId",
                ..
            })
        ));
        assert!(matches!(
            set_status(&connection, second, child, Status::Done, false),
            Err(AppError::PlanningMissing)
        ));
    }
}
