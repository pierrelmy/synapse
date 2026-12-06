pub mod assessments;
pub mod attachments;
pub mod backup;
pub mod cloud;
pub mod documents;
pub mod grade_scenarios;
pub mod grades;
pub mod meetings;
pub mod organizer;
pub mod planning;
pub mod reports;
pub(crate) mod sync;
pub mod view_preferences;
pub mod workspace;

use std::{fs, path::PathBuf, sync::Mutex, time::Duration};

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use uuid::Uuid;

use crate::domain::{Accent, AppError, Preferences, Project, ProjectInput};

const MIGRATIONS: &[&str] = &[
    include_str!("../../migrations/001_local_registry.sql"),
    include_str!("../../migrations/002_documents.sql"),
    include_str!("../../migrations/003_planning.sql"),
    include_str!("../../migrations/004_task_start_date.sql"),
    include_str!("../../migrations/005_sync_registry.sql"),
    include_str!("../../migrations/006_grades.sql"),
    include_str!("../../migrations/007_sync_grades.sql"),
    include_str!("../../migrations/008_workspace.sql"),
    include_str!("../../migrations/009_cloud_settings.sql"),
    include_str!("../../migrations/010_organization.sql"),
    include_str!("../../migrations/011_grade_dates.sql"),
    include_str!("../../migrations/012_course_meetings.sql"),
    include_str!("../../migrations/013_assessments_and_meeting_exceptions.sql"),
    include_str!("../../migrations/014_calendar_view_filters.sql"),
    include_str!("../../migrations/015_view_preferences_and_scenarios.sql"),
];

pub struct Store {
    path: PathBuf,
    connection: Mutex<Option<Connection>>,
}

impl Store {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            connection: Mutex::new(None),
        }
    }

    pub fn attachments_dir(&self) -> Result<PathBuf, AppError> {
        Ok(self
            .path
            .parent()
            .ok_or(AppError::Storage)?
            .join("attachments"))
    }

    pub fn access<T>(
        &self,
        operation: impl FnOnce(&Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut connection = self.connection.lock().map_err(|_| AppError::Storage)?;
        if connection.is_none() {
            if let Some(parent) = self.path.parent() {
                fs::create_dir_all(parent).map_err(|_| AppError::Storage)?;
            }
            let mut opened = Connection::open(&self.path).map_err(storage_error)?;
            initialize(&mut opened).map_err(storage_error)?;
            *connection = Some(opened);
        }
        operation(connection.as_ref().ok_or(AppError::Storage)?)
    }
}

fn initialize(connection: &mut Connection) -> rusqlite::Result<()> {
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.pragma_update(None, "foreign_keys", true)?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let version = usize::try_from(version).map_err(|_| rusqlite::Error::InvalidQuery)?;
    if version > MIGRATIONS.len() {
        return Err(rusqlite::Error::InvalidQuery);
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(version) {
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", (index + 1) as i64)?;
    }
    transaction.commit()
}

fn storage_error(_error: rusqlite::Error) -> AppError {
    AppError::Storage
}

fn read_project(row: &Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        repository_url: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        accent: row
            .get::<_, Option<String>>(6)?
            .map(|value| {
                use serde::Deserialize;
                Accent::deserialize(
                    serde::de::value::StrDeserializer::<serde::de::value::Error>::new(&value),
                )
                .map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        6,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })
            })
            .transpose()?,
    })
}

pub fn list_projects(connection: &Connection) -> Result<Vec<Project>, AppError> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, description, repository_url, created_at, updated_at, accent
         FROM active_projects ORDER BY updated_at DESC, id",
        )
        .map_err(storage_error)?;
    let projects = statement
        .query_map([], read_project)
        .map_err(storage_error)?;
    projects.collect::<Result<_, _>>().map_err(storage_error)
}

pub fn get_project(connection: &Connection, id: Uuid) -> Result<Project, AppError> {
    connection.query_row(
        "SELECT id, name, description, repository_url, created_at, updated_at, accent FROM active_projects WHERE id = ?1",
        [id.to_string()],
        read_project,
    ).optional().map_err(storage_error)?.ok_or(AppError::NotFound)
}

pub fn create_project(connection: &Connection, input: ProjectInput) -> Result<Project, AppError> {
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    let project = transaction
        .query_row(
            "INSERT INTO projects (id, name, description, repository_url, accent) VALUES (?1, ?2, ?3, ?4, ?5)
         RETURNING id, name, description, repository_url, created_at, updated_at, accent",
            params![
                Uuid::new_v4().to_string(),
                input.name,
                input.description,
                input.repository_url,
                input.accent.map(Accent::as_str)
            ],
            read_project,
        )
        .map_err(storage_error)?;
    transaction.commit().map_err(storage_error)?;
    Ok(project)
}

pub fn update_project(
    connection: &Connection,
    id: Uuid,
    input: ProjectInput,
) -> Result<Project, AppError> {
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    let project = transaction
        .query_row(
            "UPDATE projects SET name = ?2, description = ?3, repository_url = ?4, accent = ?5,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1
         RETURNING id, name, description, repository_url, created_at, updated_at, accent",
            params![
                id.to_string(),
                input.name,
                input.description,
                input.repository_url,
                input.accent.map(Accent::as_str)
            ],
            read_project,
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::NotFound)?;
    transaction.commit().map_err(storage_error)?;
    Ok(project)
}

pub fn get_preferences(connection: &Connection) -> Result<Option<Preferences>, AppError> {
    let json: Option<String> = connection
        .query_row(
            "SELECT appearance FROM preferences WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?;
    json.map(|json| serde_json::from_str(&json).map_err(|_| AppError::Storage))
        .transpose()
}

pub fn update_preferences(
    connection: &Connection,
    preferences: Preferences,
) -> Result<Preferences, AppError> {
    if let Some(zone) = &preferences.date_time.time_zone {
        jiff::tz::TimeZone::get(zone).map_err(|_| AppError::Validation {
            field: "timeZone",
            message: "Choisis un fuseau horaire valide.",
        })?;
    }
    let json = serde_json::to_string(&preferences).map_err(|_| AppError::Storage)?;
    connection
        .execute(
            "INSERT INTO preferences (id, appearance) VALUES (1, ?1)
         ON CONFLICT(id) DO UPDATE SET appearance = excluded.appearance",
            [json],
        )
        .map_err(storage_error)?;
    Ok(preferences)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_and_preferences_survive_reopening() {
        let path = std::env::temp_dir().join(format!("synapse-test-{}.sqlite3", Uuid::new_v4()));
        let mut connection = Connection::open(&path).unwrap();
        initialize(&mut connection).unwrap();
        assert!(list_projects(&connection).unwrap().is_empty());
        assert!(get_preferences(&connection).unwrap().is_none());
        connection
            .execute(
                "INSERT INTO preferences (id, appearance) VALUES (1, ?1)",
                [r#"{"theme":"dark","accent":"jade"}"#],
            )
            .unwrap();
        let legacy = get_preferences(&connection).unwrap().unwrap();
        assert!(matches!(
            legacy.date_time.hour_format,
            crate::domain::HourFormat::TwentyFour
        ));
        assert!(legacy.date_time.time_zone.is_none());
        let project = create_project(
            &connection,
            ProjectInput {
                name: "Travail de session".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap();
        let id = Uuid::parse_str(&project.id).unwrap();
        update_project(
            &connection,
            id,
            ProjectInput {
                name: "Projet final".into(),
                description: "Analyse".into(),
                repository_url: Some("https://github.com/org/repo".into()),
                accent: Some(Accent::Copper),
            },
        )
        .unwrap();
        update_preferences(
            &connection,
            Preferences {
                theme: crate::domain::Theme::Dark,
                accent: crate::domain::Accent::Jade,
                date_time: crate::domain::DateTimePreferences {
                    date_format: crate::domain::DateFormat::Dmy,
                    hour_format: crate::domain::HourFormat::Twelve,
                    time_zone: Some("Europe/Paris".into()),
                },
            },
        )
        .unwrap();
        drop(connection);

        let mut reopened = Connection::open(&path).unwrap();
        initialize(&mut reopened).unwrap();
        let saved = get_project(&reopened, id).unwrap();
        assert_eq!(saved.name, "Projet final");
        assert_eq!(saved.accent, Some(Accent::Copper));
        assert_eq!(saved.description, "Analyse");
        assert_eq!(saved.created_at, project.created_at);
        assert_eq!(
            saved.repository_url.as_deref(),
            Some("https://github.com/org/repo")
        );
        assert_eq!(list_projects(&reopened).unwrap()[0].id, project.id);
        assert!(matches!(
            get_project(&reopened, Uuid::new_v4()),
            Err(AppError::NotFound)
        ));
        let saved = get_preferences(&reopened).unwrap().unwrap();
        assert!(matches!(saved.theme, crate::domain::Theme::Dark));
        assert!(matches!(
            saved.date_time.date_format,
            crate::domain::DateFormat::Dmy
        ));
        assert!(matches!(
            saved.date_time.hour_format,
            crate::domain::HourFormat::Twelve
        ));
        assert_eq!(saved.date_time.time_zone.as_deref(), Some("Europe/Paris"));
        drop(reopened);
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn refuses_to_open_schema_from_a_newer_version() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection
            .pragma_update(None, "user_version", (MIGRATIONS.len() + 1) as i64)
            .unwrap();
        assert!(initialize(&mut connection).is_err());
    }
}
