use rusqlite::{Connection, OptionalExtension, params};
use uuid::Uuid;

use super::storage_error;
use crate::domain::AppError;

pub fn grade_sort(db: &Connection, course: Uuid) -> Result<String, AppError> {
    db.query_row(
        "SELECT grade_sort FROM course_view_preferences WHERE course_id=?1",
        [course.to_string()],
        |row| row.get(0),
    )
    .optional()
    .map(|value| value.unwrap_or_else(|| "name-asc".to_owned()))
    .map_err(storage_error)
}

pub fn set_grade_sort(db: &Connection, course: Uuid, sort: String) -> Result<String, AppError> {
    db.execute(
        "INSERT INTO course_view_preferences (course_id, grade_sort) VALUES (?1, ?2)
         ON CONFLICT(course_id) DO UPDATE SET grade_sort=excluded.grade_sort",
        params![course.to_string(), sort],
    )
    .map_err(storage_error)?;
    Ok(sort)
}

pub fn planning_view(db: &Connection, project: Uuid, section: &str) -> Result<String, AppError> {
    db.query_row(
        "SELECT view FROM planning_view_preferences WHERE project_id=?1 AND section=?2",
        params![project.to_string(), section],
        |row| row.get(0),
    )
    .optional()
    .map(|value| value.unwrap_or_else(|| "list".to_owned()))
    .map_err(storage_error)
}

pub fn set_planning_view(
    db: &Connection,
    project: Uuid,
    section: &str,
    view: String,
) -> Result<String, AppError> {
    db.execute(
        "INSERT INTO planning_view_preferences (project_id, section, view) VALUES (?1, ?2, ?3)
         ON CONFLICT(project_id, section) DO UPDATE SET view=excluded.view",
        params![project.to_string(), section, view],
    )
    .map_err(storage_error)?;
    Ok(view)
}
