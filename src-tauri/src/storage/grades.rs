use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use uuid::Uuid;

use super::{assessments, storage_error};
use crate::domain::{
    AppError,
    grades::{
        AssessmentChange, Course, CourseDetail, CourseInput, CourseProgress, CourseSummary,
        FULL_PERCENT, Grade, GradeInput, GradeLink, GradePoints, Target, TargetKind,
    },
};

fn read_course(row: &Row<'_>) -> rusqlite::Result<Course> {
    Ok(Course {
        id: row.get(0)?,
        name: row.get(1)?,
        pass_threshold: row.get(2)?,
    })
}

const COURSE_PROGRESS_SELECT: &str =
    "SELECT c.id, c.name, c.pass_threshold, coalesce(sum(g.weight), 0),
            coalesce(sum(g.weight) FILTER (WHERE g.score IS NOT NULL), 0),
            coalesce(sum(g.score * g.weight), 0),
            count(g.score), count(g.id) - count(g.score)
     FROM courses c LEFT JOIN grades g ON g.course_id = c.id";

fn read_summary(row: &Row<'_>) -> rusqlite::Result<CourseSummary> {
    Ok(CourseSummary {
        course: read_course(row)?,
        progress: CourseProgress {
            assigned_weight: row.get(3)?,
            scored_weight: row.get(4)?,
            earned: row.get(5)?,
            scored_count: row.get(6)?,
            pending_count: row.get(7)?,
        },
    })
}

pub fn list(connection: &Connection) -> Result<Vec<CourseSummary>, AppError> {
    let mut statement = connection
        .prepare(&format!(
            "{COURSE_PROGRESS_SELECT} GROUP BY c.id ORDER BY c.name COLLATE NOCASE, c.id"
        ))
        .map_err(storage_error)?;
    statement
        .query_map([], read_summary)
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)
}

fn course(connection: &Connection, id: &str) -> Result<Course, AppError> {
    connection
        .query_row(
            "SELECT id, name, pass_threshold FROM courses WHERE id = ?1",
            [id],
            read_course,
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::CourseMissing)
}

pub fn get(connection: &Connection, id: Uuid) -> Result<CourseDetail, AppError> {
    let tx = connection.unchecked_transaction().map_err(storage_error)?;
    let id = id.to_string();
    let course = tx
        .query_row(
            &format!("{COURSE_PROGRESS_SELECT} WHERE c.id = ?1 GROUP BY c.id"),
            [&id],
            read_summary,
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::CourseMissing)?;
    let grades = {
        let mut statement = tx.prepare(
            "SELECT g.id, g.name, g.score, g.weight, g.project_id, g.milestone_id, g.task_id,
                    p.name, m.project_id, m.title, t.project_id, t.title, g.points_earned, g.points_max, g.date,
                    a.kind,a.start_time,a.time_zone,a.reminder_hours
             FROM grades g
             LEFT JOIN grade_assessments a ON a.grade_id=g.id
             LEFT JOIN projects p ON p.id = g.project_id
             LEFT JOIN milestones m ON m.id = g.milestone_id
             LEFT JOIN tasks t ON t.id = g.task_id
             WHERE g.course_id = ?1 ORDER BY g.name COLLATE NOCASE, g.id",
        ).map_err(storage_error)?;
        statement
            .query_map([id], read_grade)
            .map_err(storage_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage_error)?
    };
    tx.commit().map_err(storage_error)?;
    Ok(CourseDetail { course, grades })
}

fn read_grade(row: &Row<'_>) -> rusqlite::Result<Grade> {
    let link = if let Some(id) = row.get::<_, Option<String>>(4)? {
        Some(GradeLink {
            kind: TargetKind::Project,
            project_id: id.clone(),
            id,
            title: row.get(7)?,
        })
    } else if let Some(id) = row.get(5)? {
        Some(GradeLink {
            kind: TargetKind::Milestone,
            id,
            project_id: row.get(8)?,
            title: row.get(9)?,
        })
    } else if let Some(id) = row.get(6)? {
        Some(GradeLink {
            kind: TargetKind::Task,
            id,
            project_id: row.get(10)?,
            title: row.get(11)?,
        })
    } else {
        None
    };
    let points = row
        .get::<_, Option<u32>>(12)?
        .map(|earned| {
            let max = row.get(13)?;
            Ok::<_, rusqlite::Error>(GradePoints { earned, max })
        })
        .transpose()?;
    Ok(Grade {
        points,
        id: row.get(0)?,
        name: row.get(1)?,
        date: row.get(14)?,
        score: row.get(2)?,
        weight: row.get(3)?,
        link,
        assessment: assessments::read(row, 15)?,
    })
}

pub fn save_course(
    connection: &Connection,
    id: Option<Uuid>,
    input: CourseInput,
) -> Result<Course, AppError> {
    let sql = if id.is_some() {
        "UPDATE courses SET name = ?2, pass_threshold = ?3 WHERE id = ?1 RETURNING id, name, pass_threshold"
    } else {
        "INSERT INTO courses (id, name, pass_threshold) VALUES (?1, ?2, ?3) RETURNING id, name, pass_threshold"
    };
    connection
        .query_row(
            sql,
            params![
                id.unwrap_or_else(Uuid::new_v4).to_string(),
                input.name,
                input.pass_threshold
            ],
            read_course,
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::CourseMissing)
}

pub fn remove_course(connection: &Connection, id: Uuid) -> Result<(), AppError> {
    if connection
        .execute("DELETE FROM courses WHERE id = ?1", [id.to_string()])
        .map_err(storage_error)?
        == 0
    {
        return Err(AppError::CourseMissing);
    }
    Ok(())
}

#[cfg(test)]
pub fn save_grade(
    connection: &Connection,
    course_id: Uuid,
    id: Option<Uuid>,
    input: GradeInput,
) -> Result<(), AppError> {
    save_grade_with_assessment(connection, course_id, id, input, None)
}

pub fn save_grade_with_assessment(
    connection: &Connection,
    course_id: Uuid,
    id: Option<Uuid>,
    input: GradeInput,
    assessment: Option<AssessmentChange>,
) -> Result<(), AppError> {
    if let Some(AssessmentChange::Set { assessment }) = &assessment {
        assessments::validate(assessment, input.date.as_deref())?;
    }
    let tx = Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
        .map_err(storage_error)?;
    let course_id = course_id.to_string();
    course(&tx, &course_id)?;
    let grade_id = id.unwrap_or_else(Uuid::new_v4).to_string();
    if !weight_fits(&tx, &course_id, &grade_id, input.weight).map_err(storage_error)? {
        return Err(AppError::Validation {
            field: "weight",
            message: "La pondération totale du cours ne peut pas dépasser 100 %.",
        });
    }

    let (project, milestone, task) = target_columns(input.target);
    let sql = if id.is_some() {
        "UPDATE grades SET name = ?3, score = ?4, weight = ?5, project_id = ?6, milestone_id = ?7, task_id = ?8, points_earned=?9, points_max=?10, date = ?11
         WHERE course_id = ?1 AND id = ?2"
    } else {
        "INSERT INTO grades (course_id, id, name, score, weight, project_id, milestone_id, task_id, points_earned, points_max, date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"
    };
    let changed = tx
        .execute(
            sql,
            params![
                course_id,
                grade_id,
                input.name,
                input.score,
                input.weight,
                project,
                milestone,
                task,
                input.points.as_ref().map(|points| points.earned),
                input.points.as_ref().map(|points| points.max),
                input.date,
            ],
        )
        .map_err(|error| match error {
            rusqlite::Error::SqliteFailure(error, _)
                if error.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY =>
            {
                AppError::Validation {
                    field: "target",
                    message: "L’élément lié est introuvable. Choisis un autre élément.",
                }
            }
            error => storage_error(error),
        })?;
    if changed == 0 {
        return Err(AppError::GradeMissing);
    }
    if let Some(change) = assessment {
        assessments::save(&tx, &grade_id, change)?;
    }
    tx.commit().map_err(storage_error)
}

pub(super) fn weight_fits(
    connection: &Connection,
    course: &str,
    grade: &str,
    weight: u32,
) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT coalesce(sum(weight), 0) + ?3 <= ?4 FROM grades WHERE course_id = ?1 AND id <> ?2",
        params![course, grade, weight, FULL_PERCENT],
        |row| row.get(0),
    )
}

pub(super) fn target_columns(
    target: Option<Target>,
) -> (Option<String>, Option<String>, Option<String>) {
    match target {
        Some(Target::Project(id)) => (Some(id.to_string()), None, None),
        Some(Target::Milestone(id)) => (None, Some(id.to_string()), None),
        Some(Target::Task(id)) => (None, None, Some(id.to_string())),
        None => (None, None, None),
    }
}

pub fn remove_grade(connection: &Connection, course_id: Uuid, id: Uuid) -> Result<(), AppError> {
    if connection
        .execute(
            "DELETE FROM grades WHERE course_id = ?1 AND id = ?2",
            params![course_id.to_string(), id.to_string()],
        )
        .map_err(storage_error)?
        == 0
    {
        return Err(AppError::GradeMissing);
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

    fn course_id(db: &Connection, name: &str) -> Uuid {
        save_course(
            db,
            None,
            CourseInput {
                name: name.into(),
                pass_threshold: Some(6000),
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap()
    }

    fn input(name: &str, weight: u32, target: Option<Target>) -> GradeInput {
        GradeInput {
            points: None,
            name: name.into(),
            date: None,
            score: Some(8550),
            weight,
            target,
        }
    }

    #[test]
    fn migrates_existing_grades_and_saves_optional_dates_without_history() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(&super::super::MIGRATIONS[..10].join("\n"))
            .unwrap();
        db.pragma_update(None, "user_version", 10).unwrap();
        let course = course_id(&db, "Analyse");
        let grade = Uuid::new_v4();
        db.execute(
            "INSERT INTO grades (id, course_id, name, weight) VALUES (?1, ?2, 'Examen', 5000)",
            params![grade.to_string(), course.to_string()],
        )
        .unwrap();
        db.execute("UPDATE grades SET score = 8550", []).unwrap();
        db.execute(
            "INSERT INTO item_history(kind,subject,snapshot) VALUES ('document','note','{}')",
            [],
        )
        .unwrap();
        initialize(&mut db).unwrap();
        assert_eq!(get(&db, course).unwrap().grades[0].date, None);

        let dated = GradeInput {
            date: Some("2028-02-29".into()),
            ..input("Examen", 5000, None)
        };
        assert!(matches!(
            GradeInput {
                date: Some("2027-02-29".into()),
                ..input("Examen", 5000, None)
            }
            .validate(),
            Err(AppError::Validation { field: "date", .. })
        ));
        save_grade(&db, course, Some(grade), dated.validate().unwrap()).unwrap();
        assert_eq!(
            get(&db, course).unwrap().grades[0].date.as_deref(),
            Some("2028-02-29")
        );
        save_grade(&db, course, Some(grade), input("Examen final", 5000, None)).unwrap();
        assert_eq!(get(&db, course).unwrap().grades[0].date, None);
        assert_eq!(
            db.query_row("SELECT kind FROM item_history", [], |row| row
                .get::<_, String>(0))
                .unwrap(),
            "document"
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM item_history WHERE kind = 'grade'",
                [],
                |row| row.get::<_, u32>(0)
            )
            .unwrap(),
            0
        );
    }

    #[test]
    fn updates_grades_without_exceeding_the_course_weight_or_crossing_courses() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let id = course_id(&db, "Analyse");
        let other = course_id(&db, "Statistiques");
        save_grade(&db, id, None, input("Examen", 4000, None)).unwrap();
        let grade_id = get(&db, id).unwrap().grades[0].id.parse().unwrap();
        save_grade(
            &db,
            id,
            None,
            GradeInput {
                score: None,
                ..input("Projet", 6000, None)
            },
        )
        .unwrap();
        assert!(matches!(
            save_grade(&db, id, Some(grade_id), input("Examen", 4001, None)),
            Err(AppError::Validation {
                field: "weight",
                ..
            })
        ));
        save_grade(
            &db,
            id,
            Some(grade_id),
            input("Examen intermédiaire", 4000, None),
        )
        .unwrap();
        assert!(matches!(
            remove_grade(&db, other, grade_id),
            Err(AppError::GradeMissing)
        ));
        let detail = get(&db, id).unwrap();
        assert_eq!(detail.course.course.pass_threshold, Some(6000));
        let progress = detail.course.progress;
        assert_eq!(progress.assigned_weight, 10000);
        assert_eq!(progress.scored_weight, 4000);
        assert_eq!(progress.earned, 34_200_000);
        assert_eq!((progress.scored_count, progress.pending_count), (1, 1));
        let summaries = list(&db).unwrap();
        assert_eq!(summaries[0].progress.earned, progress.earned);
        assert_eq!(summaries[1].progress.pending_count, 0);
        assert_eq!(detail.grades[0].name, "Examen intermédiaire");
        assert_eq!(detail.grades[0].score, Some(8550));
        assert_eq!(detail.grades[1].score, None);
        assert_eq!(
            detail.grades.iter().map(|grade| grade.weight).sum::<u32>(),
            FULL_PERCENT
        );
        remove_grade(&db, id, grade_id).unwrap();
        assert_eq!(get(&db, id).unwrap().grades.len(), 1);
        remove_course(&db, id).unwrap();
        assert_eq!(list(&db).unwrap().len(), 1);
        assert_eq!(
            db.query_row("SELECT count(*) FROM grades", [], |row| row
                .get::<_, u32>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn links_each_kind_and_preserves_grades_when_related_items_disappear() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let project = create_project(
            &db,
            ProjectInput {
                name: "Session".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        let milestone = planning::save_milestone(
            &db,
            project,
            None,
            MilestoneInput {
                title: "Remise".into(),
                status: Status::Todo,
                due_date: "2027-02-25".into(),
            },
        )
        .unwrap()
        .parse()
        .unwrap();
        let task = planning::save_task(
            &db,
            project,
            None,
            TaskInput {
                title: "Rédiger".into(),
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
        let id = course_id(&db, "Analyse");
        save_grade(
            &db,
            id,
            None,
            input("A", 1000, Some(Target::Project(project))),
        )
        .unwrap();
        save_grade(
            &db,
            id,
            None,
            input("B", 1000, Some(Target::Milestone(milestone))),
        )
        .unwrap();
        save_grade(&db, id, None, input("C", 1000, Some(Target::Task(task)))).unwrap();
        assert!(matches!(
            save_grade(
                &db,
                id,
                None,
                input("D", 1000, Some(Target::Task(Uuid::new_v4())))
            ),
            Err(AppError::Validation {
                field: "target",
                ..
            })
        ));
        let detail = get(&db, id).unwrap();
        let titles: Vec<_> = detail
            .grades
            .iter()
            .map(|grade| grade.link.as_ref().unwrap().title.as_str())
            .collect();
        assert_eq!(titles, ["Session", "Remise", "Rédiger"]);
        assert!(
            detail
                .grades
                .iter()
                .all(|grade| grade.link.as_ref().unwrap().project_id == project.to_string())
        );
        db.execute("DELETE FROM projects WHERE id = ?1", [project.to_string()])
            .unwrap();
        let detail = get(&db, id).unwrap();
        assert_eq!(detail.grades.len(), 3);
        assert!(detail.grades.iter().all(|grade| grade.link.is_none()));
    }
}
