use std::sync::Arc;
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::{
    domain::{AppError, Preferences, Project, ProjectInput, parse_repository_url},
    platform,
    storage::{self, Store},
};

type Registry<'a> = State<'a, Arc<Store>>;

async fn access<T: Send + 'static>(
    registry: Registry<'_>,
    operation: impl FnOnce(&rusqlite::Connection) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || store.access(operation))
        .await
        .map_err(|_| AppError::Storage)?
}

fn parse_id(id: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(id).map_err(|_| AppError::NotFound)
}

#[tauri::command]
pub async fn list_projects(registry: Registry<'_>) -> Result<Vec<Project>, AppError> {
    access(registry, storage::list_projects).await
}

#[tauri::command]
pub async fn get_project(registry: Registry<'_>, id: String) -> Result<Project, AppError> {
    let id = parse_id(&id)?;
    access(registry, move |connection| {
        storage::get_project(connection, id)
    })
    .await
}

#[tauri::command]
pub async fn create_project(
    registry: Registry<'_>,
    input: ProjectInput,
) -> Result<Project, AppError> {
    let input = input.validate()?;
    access(registry, move |connection| {
        storage::create_project(connection, input)
    })
    .await
}

#[tauri::command]
pub async fn update_project(
    registry: Registry<'_>,
    id: String,
    input: ProjectInput,
) -> Result<Project, AppError> {
    let id = parse_id(&id)?;
    let input = input.validate()?;
    with_reminders(registry, move |connection| {
        storage::update_project(connection, id, input)
    })
    .await
}

#[tauri::command]
pub async fn open_project_repository(
    app: AppHandle,
    registry: Registry<'_>,
    id: String,
) -> Result<(), AppError> {
    let repository = get_project(registry, id)
        .await?
        .repository_url
        .ok_or(AppError::NotFound)?;
    platform::open_repository(&app, parse_repository_url(&repository)?)
}

#[tauri::command]
pub async fn get_preferences(registry: Registry<'_>) -> Result<Option<Preferences>, AppError> {
    access(registry, storage::get_preferences).await
}

#[tauri::command]
pub async fn update_preferences(
    registry: Registry<'_>,
    preferences: Preferences,
) -> Result<Preferences, AppError> {
    access(registry, move |connection| {
        storage::update_preferences(connection, preferences)
    })
    .await
}

use crate::storage::{grade_scenarios, view_preferences};

#[tauri::command]
pub async fn get_grade_sort(registry: Registry<'_>, course_id: Uuid) -> Result<String, AppError> {
    access(registry, move |db| {
        view_preferences::grade_sort(db, course_id)
    })
    .await
}

#[tauri::command]
pub async fn set_grade_sort(
    registry: Registry<'_>,
    course_id: Uuid,
    sort: String,
) -> Result<String, AppError> {
    access(registry, move |db| {
        view_preferences::set_grade_sort(db, course_id, sort)
    })
    .await
}

#[tauri::command]
pub async fn get_planning_view(
    registry: Registry<'_>,
    project_id: Uuid,
    section: String,
) -> Result<String, AppError> {
    access(registry, move |db| {
        view_preferences::planning_view(db, project_id, &section)
    })
    .await
}

#[tauri::command]
pub async fn set_planning_view(
    registry: Registry<'_>,
    project_id: Uuid,
    section: String,
    view: String,
) -> Result<String, AppError> {
    access(registry, move |db| {
        view_preferences::set_planning_view(db, project_id, &section, view)
    })
    .await
}

#[tauri::command]
pub async fn list_grade_scenarios(
    registry: Registry<'_>,
    course_id: Uuid,
) -> Result<Vec<grade_scenarios::Scenario>, AppError> {
    access(registry, move |db| grade_scenarios::list(db, course_id)).await
}

#[tauri::command]
pub async fn save_grade_scenario(
    registry: Registry<'_>,
    course_id: Uuid,
    id: Option<Uuid>,
    input: grade_scenarios::ScenarioInput,
) -> Result<grade_scenarios::Scenario, AppError> {
    access(registry, move |db| {
        grade_scenarios::save(db, course_id, id, input)
    })
    .await
}

#[tauri::command]
pub async fn remove_grade_scenario(
    registry: Registry<'_>,
    course_id: Uuid,
    id: Uuid,
) -> Result<(), AppError> {
    access(registry, move |db| {
        grade_scenarios::remove(db, course_id, id)
    })
    .await
}

use crate::{
    domain::documents::{Document, DocumentInput, DocumentSummary},
    storage::{attachments, documents},
};

#[tauri::command]
pub async fn list_documents(
    registry: Registry<'_>,
    project_id: String,
) -> Result<Vec<DocumentSummary>, AppError> {
    let project = parse_id(&project_id)?;
    access(registry, move |connection| {
        documents::list(connection, project)
    })
    .await
}

#[tauri::command]
pub async fn get_document(
    registry: Registry<'_>,
    project_id: String,
    id: String,
) -> Result<Document, AppError> {
    let project = parse_id(&project_id)?;
    let id = Uuid::parse_str(&id).map_err(|_| AppError::DocumentMissing)?;
    access(registry, move |connection| {
        documents::get(connection, project, id)
    })
    .await
}

#[tauri::command]
pub async fn create_note(
    registry: Registry<'_>,
    project_id: String,
    input: DocumentInput,
) -> Result<Document, AppError> {
    let project = parse_id(&project_id)?;
    let input = input.validate()?;
    access(registry, move |connection| {
        documents::create_note(connection, project, input)
    })
    .await
}

#[tauri::command]
pub async fn update_document(
    registry: Registry<'_>,
    project_id: String,
    id: String,
    input: DocumentInput,
) -> Result<Document, AppError> {
    let project = parse_id(&project_id)?;
    let id = Uuid::parse_str(&id).map_err(|_| AppError::DocumentMissing)?;
    let input = input.validate()?;
    access(registry, move |connection| {
        documents::update(connection, project, id, input)
    })
    .await
}

#[tauri::command]
pub async fn import_attachment(
    app: AppHandle,
    registry: Registry<'_>,
    project_id: String,
) -> Result<Option<Document>, AppError> {
    let project = parse_id(&project_id)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        store.access(|connection| storage::get_project(connection, project))?;
        platform::select_attachment(&app)?
            .map(|source| attachments::import(&store, project, &source))
            .transpose()
    })
    .await
    .map_err(|_| AppError::FileCopy)?
}

#[tauri::command]
pub async fn open_attachment(
    app: AppHandle,
    registry: Registry<'_>,
    project_id: String,
    id: String,
) -> Result<(), AppError> {
    let project = parse_id(&project_id)?;
    let id = Uuid::parse_str(&id).map_err(|_| AppError::DocumentMissing)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let path = attachments::path_for_open(&store, project, id)?;
        platform::open_attachment(&app, &path)
    })
    .await
    .map_err(|_| AppError::FileOpen)?
}

#[tauri::command]
pub async fn import_model_bundle(
    app: AppHandle,
    registry: Registry<'_>,
    project_id: String,
) -> Result<Option<Document>, AppError> {
    let project = parse_id(&project_id)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        store.access(|connection| storage::get_project(connection, project))?;
        platform::select_model_bundle(&app)?
            .map(|paths| attachments::import_model_bundle(&store, project, &paths))
            .transpose()
    })
    .await
    .map_err(|_| AppError::FileCopy)?
}

#[tauri::command]
pub async fn attachment_size(
    registry: Registry<'_>,
    project_id: String,
    id: Uuid,
) -> Result<u64, AppError> {
    let project = parse_id(&project_id)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let (_, size, _) = attachments::file_for_preview(&store, project, id)?;
        Ok(size)
    })
    .await
    .map_err(|_| AppError::FileMissing)?
}

#[tauri::command]
pub async fn read_attachment(
    registry: Registry<'_>,
    project_id: String,
    id: Uuid,
    offset: u64,
    length: u64,
) -> Result<tauri::ipc::Response, AppError> {
    let project = parse_id(&project_id)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let (file, size, _) = attachments::file_for_preview(&store, project, id)?;
        if length > attachments::PREVIEW_CHUNK_BYTES || offset > size || length > size - offset {
            return Err(AppError::FileMissing);
        }
        Ok(tauri::ipc::Response::new(attachments::read_region(
            file, offset, length,
        )?))
    })
    .await
    .map_err(|_| AppError::FileMissing)?
}

#[tauri::command]
pub async fn preview_attachment(
    registry: Registry<'_>,
    project_id: String,
    id: Uuid,
) -> Result<(), AppError> {
    let project = parse_id(&project_id)?;
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let path = attachments::path_for_open(&store, project, id)?;
        let title = store
            .access(|connection| documents::get(connection, project, id))?
            .summary
            .title;
        platform::services::invoke(
            serde_json::json!({"operation":"preview_file", "filePath":path, "fileName":title}),
        )
        .map(|_| ())
        .map_err(|_| AppError::FileOpen)
    })
    .await
    .map_err(|_| AppError::FileOpen)?
}

use crate::{
    domain::planning::{MilestoneInput, Planning, Status, TaskInput},
    storage::planning,
};

#[tauri::command]
pub async fn get_planning(registry: Registry<'_>, project_id: Uuid) -> Result<Planning, AppError> {
    access(registry, move |connection| {
        planning::get(connection, project_id)
    })
    .await
}

#[tauri::command]
pub async fn save_task(
    registry: Registry<'_>,
    project_id: Uuid,
    id: Option<Uuid>,
    input: TaskInput,
) -> Result<String, AppError> {
    let input = input.validate()?;
    with_reminders(registry, move |connection| {
        planning::save_task(connection, project_id, id, input)
    })
    .await
}

#[tauri::command]
pub async fn save_milestone(
    registry: Registry<'_>,
    project_id: Uuid,
    id: Option<Uuid>,
    input: MilestoneInput,
) -> Result<String, AppError> {
    let input = input.validate()?;
    with_reminders(registry, move |connection| {
        planning::save_milestone(connection, project_id, id, input)
    })
    .await
}

#[tauri::command]
pub async fn set_task_milestone(
    registry: Registry<'_>,
    project_id: Uuid,
    id: Uuid,
    milestone_id: Option<Uuid>,
) -> Result<(), AppError> {
    with_reminders(registry, move |connection| {
        planning::set_task_milestone(connection, project_id, id, milestone_id)
    })
    .await
}

#[tauri::command]
pub async fn set_task_status(
    registry: Registry<'_>,
    project_id: Uuid,
    id: Uuid,
    status: Status,
) -> Result<(), AppError> {
    with_reminders(registry, move |connection| {
        planning::set_status(connection, project_id, id, status, false)
    })
    .await
}

#[tauri::command]
pub async fn set_milestone_status(
    registry: Registry<'_>,
    project_id: Uuid,
    id: Uuid,
    status: Status,
) -> Result<(), AppError> {
    with_reminders(registry, move |connection| {
        planning::set_status(connection, project_id, id, status, true)
    })
    .await
}

#[tauri::command]
pub async fn get_icloud_status() -> platform::cloudkit::AccountStatus {
    tauri::async_runtime::spawn_blocking(platform::cloudkit::account_status)
        .await
        .unwrap_or(platform::cloudkit::AccountStatus::Unknown)
}

use crate::{
    domain::grades::{Course, CourseDetail, CourseInput, CourseSummary, GradeInput},
    storage::grades,
};

#[tauri::command]
pub async fn list_courses(registry: Registry<'_>) -> Result<Vec<CourseSummary>, AppError> {
    access(registry, grades::list).await
}

#[tauri::command]
pub async fn get_course(registry: Registry<'_>, id: Uuid) -> Result<CourseDetail, AppError> {
    access(registry, move |connection| grades::get(connection, id)).await
}

#[tauri::command]
pub async fn save_course(
    registry: Registry<'_>,
    id: Option<Uuid>,
    input: CourseInput,
) -> Result<Course, AppError> {
    let input = input.validate()?;
    access(registry, move |connection| {
        grades::save_course(connection, id, input)
    })
    .await
}

#[tauri::command]
pub async fn remove_course(registry: Registry<'_>, id: Uuid) -> Result<(), AppError> {
    with_reminders(registry, move |connection| {
        grades::remove_course(connection, id)
    })
    .await
}

#[tauri::command]
pub async fn save_grade(
    registry: Registry<'_>,
    course_id: Uuid,
    id: Option<Uuid>,
    input: GradeInput,
    assessment: Option<crate::domain::grades::AssessmentChange>,
) -> Result<(), AppError> {
    use crate::{domain::grades::AssessmentChange, storage::assessments};
    let input = input.validate()?;
    with_store(registry, move |store| {
        if let Some(AssessmentChange::Set { assessment }) = &assessment {
            let start = assessments::validate(assessment, input.date.as_deref())?;
            if let Some(hours) = assessment.reminder_hours.filter(|_| input.score.is_none()) {
                let time = assessments::reminder_time(start, hours)?;
                let existing = store.access(|db| assessments::saved_reminder(db, course_id, id))?;
                if existing != Some(time) {
                    platform::reminders::authorize_assessment(time)?;
                }
            }
        }
        store.access(|db| {
            grades::save_grade_with_assessment(db, course_id, id, input, assessment)
        })?;
        let _ = platform::reminders::refresh(store);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn remove_grade(
    registry: Registry<'_>,
    course_id: Uuid,
    id: Uuid,
) -> Result<(), AppError> {
    with_reminders(registry, move |connection| {
        grades::remove_grade(connection, course_id, id)
    })
    .await
}

use crate::storage::{backup, cloud, sync::Kind, workspace};

async fn with_store<T: Send + 'static>(
    registry: Registry<'_>,
    operation: impl FnOnce(&Store) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let store = Arc::clone(registry.inner());
    tauri::async_runtime::spawn_blocking(move || operation(&store))
        .await
        .map_err(|_| AppError::Storage)?
}

async fn with_reminders<T: Send + 'static>(
    registry: Registry<'_>,
    operation: impl FnOnce(&rusqlite::Connection) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    with_store(registry, move |store| {
        let saved = store.access(operation)?;
        let _ = platform::reminders::refresh(store);
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn workspace_deadlines(
    registry: Registry<'_>,
) -> Result<Vec<workspace::Deadline>, AppError> {
    access(registry, workspace::deadlines).await
}

#[tauri::command]
pub async fn search_workspace(
    registry: Registry<'_>,
    query: String,
) -> Result<Vec<workspace::SearchHit>, AppError> {
    access(registry, move |db| workspace::search(db, &query)).await
}

#[tauri::command]
pub async fn list_sessions(registry: Registry<'_>) -> Result<workspace::Sessions, AppError> {
    access(registry, workspace::sessions).await
}

#[tauri::command]
pub async fn save_session(
    registry: Registry<'_>,
    id: Option<Uuid>,
    name: String,
    archived: bool,
) -> Result<String, AppError> {
    with_reminders(registry, move |db| {
        workspace::save_session(db, id, name, archived)
    })
    .await
}

#[tauri::command]
pub async fn assign_session(
    registry: Registry<'_>,
    kind: workspace::MemberKind,
    id: Uuid,
    session: Option<Uuid>,
) -> Result<(), AppError> {
    with_reminders(registry, move |db| workspace::assign(db, kind, id, session)).await
}

#[tauri::command]
pub async fn set_reminder(
    registry: Registry<'_>,
    kind: workspace::ReminderKind,
    id: Uuid,
    days: Option<u32>,
) -> Result<u32, AppError> {
    with_store(registry, move |store| {
        platform::reminders::set(store, kind, id, days)
    })
    .await
}

#[tauri::command]
pub async fn cloud_status(registry: Registry<'_>) -> Result<cloud::Status, AppError> {
    access(registry, cloud::status).await
}

#[tauri::command]
pub async fn cloud_enable(registry: Registry<'_>, enabled: bool) -> Result<(), AppError> {
    with_store(registry, move |store| cloud::set_enabled(store, enabled)).await
}

#[tauri::command]
pub async fn cloud_sync(registry: Registry<'_>) -> Result<cloud::Status, AppError> {
    with_store(registry, |store| {
        let status = cloud::tick(store)?;
        if status.enabled() {
            let _ = platform::reminders::refresh(store);
        }
        Ok(status)
    })
    .await
}

#[tauri::command]
pub async fn cloud_resolve(
    registry: Registry<'_>,
    kind: Kind,
    id: Uuid,
    version: String,
    keep_local: bool,
) -> Result<(), AppError> {
    with_store(registry, move |store| {
        cloud::resolve(store, kind, id, &version, keep_local)?;
        let _ = platform::reminders::refresh(store);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn export_backup(app: AppHandle, registry: Registry<'_>) -> Result<bool, AppError> {
    with_store(registry, move |store| {
        let directory = backup::directory(store)?.join(Uuid::new_v4().to_string());
        std::fs::create_dir(&directory).map_err(|_| AppError::BackupFailed)?;
        let name = "Synapse.synapsebackup";
        let source = directory.join(name);
        let result = (|| {
            backup::export(store, &source, &app.package_info().version.to_string())?;
            export_file(&app, &source, name, "synapsebackup", "Sauvegarde Synapse")
        })();
        let _ = std::fs::remove_file(&source);
        let _ = std::fs::remove_dir(&directory);
        result
    })
    .await
}

fn export_file(
    _app: &AppHandle,
    source: &std::path::Path,
    _name: &str,
    _extension: &str,
    _label: &str,
) -> Result<bool, AppError> {
    #[cfg(target_os = "ios")]
    {
        let response = platform::services::invoke(serde_json::json!({
            "operation":"export_file", "filePath":source.to_str().ok_or(AppError::BackupFailed)?,
        }))
        .map_err(|_| AppError::BackupFailed)?;
        response.exported.ok_or(AppError::BackupFailed)
    }
    #[cfg(not(target_os = "ios"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let Some(destination) = _app
            .dialog()
            .file()
            .set_title("Exporter")
            .add_filter(_label, &[_extension])
            .set_file_name(_name)
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let destination = destination
            .into_path()
            .map_err(|_| AppError::BackupFailed)?;
        if destination.extension().and_then(|ext| ext.to_str()) != Some(_extension) {
            return Err(AppError::BackupFailed);
        }
        let temporary = destination.with_extension(format!("{}.partial", Uuid::new_v4()));
        let result = (|| {
            std::fs::copy(source, &temporary)?;
            std::fs::File::open(&temporary)?.sync_all()?;
            std::fs::rename(&temporary, destination)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        result.map(|_| true).map_err(|_| AppError::BackupFailed)
    }
}

#[tauri::command]
pub async fn inspect_backup(
    app: AppHandle,
    registry: Registry<'_>,
) -> Result<Option<backup::Preview>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    with_store(registry, move |store| {
        let Some(file) = app
            .dialog()
            .file()
            .set_title("Ouvrir une sauvegarde")
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        backup::stage(
            store,
            &file.into_path().map_err(|_| AppError::BackupInvalid)?,
        )
        .map(Some)
    })
    .await
}

#[tauri::command]
pub async fn discard_backup(registry: Registry<'_>, token: Uuid) -> Result<(), AppError> {
    with_store(registry, move |store| backup::discard(store, token)).await
}

#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    registry: Registry<'_>,
    token: Uuid,
) -> Result<backup::RestoreOutcome, AppError> {
    with_store(registry, move |store| {
        let outcome = backup::restore(store, token, &app.package_info().version.to_string())?;
        let _ = platform::reminders::refresh(store);
        Ok(outcome)
    })
    .await
}

use crate::storage::{meetings, organizer, reports};

#[tauri::command]
pub async fn list_inbox(registry: Registry<'_>) -> Result<Vec<organizer::Capture>, AppError> {
    access(registry, organizer::inbox).await
}

#[tauri::command]
pub async fn quick_capture(
    registry: Registry<'_>,
    kind: String,
    title: String,
    due: Option<String>,
) -> Result<(), AppError> {
    access(registry, move |db| {
        organizer::capture(db, &kind, &title, due)
    })
    .await
}

#[tauri::command]
pub async fn file_capture(
    registry: Registry<'_>,
    id: Uuid,
    project: Option<Uuid>,
) -> Result<Option<String>, AppError> {
    access(registry, move |db| organizer::file_capture(db, id, project)).await
}

#[tauri::command]
pub async fn list_trash(registry: Registry<'_>) -> Result<Vec<organizer::TrashItem>, AppError> {
    access(registry, organizer::trash).await
}

#[tauri::command]
pub async fn set_item_trash(
    registry: Registry<'_>,
    kind: organizer::ItemKind,
    id: Uuid,
    deleted: bool,
) -> Result<(), AppError> {
    with_reminders(registry, move |db| {
        organizer::set_trash(db, kind, id, deleted)
    })
    .await
}

#[tauri::command]
pub async fn list_dependencies(
    registry: Registry<'_>,
    project: Uuid,
) -> Result<Vec<organizer::Dependency>, AppError> {
    access(registry, move |db| organizer::dependencies(db, project)).await
}

#[tauri::command]
pub async fn set_dependency(
    registry: Registry<'_>,
    project: Uuid,
    task: Uuid,
    prerequisite: Uuid,
    enabled: bool,
) -> Result<(), AppError> {
    access(registry, move |db| {
        organizer::set_dependency(db, project, task, prerequisite, enabled)
    })
    .await
}

#[tauri::command]
pub async fn list_course_letters(
    registry: Registry<'_>,
    course: Uuid,
) -> Result<Vec<organizer::Letter>, AppError> {
    access(registry, move |db| organizer::letters(db, course)).await
}

#[tauri::command]
pub async fn save_course_letters(
    registry: Registry<'_>,
    course: Uuid,
    letters: Vec<organizer::Letter>,
) -> Result<(), AppError> {
    access(registry, move |db| {
        organizer::save_letters(db, course, letters)
    })
    .await
}

#[tauri::command]
pub async fn list_item_history(
    registry: Registry<'_>,
    kind: organizer::ItemKind,
    id: Uuid,
) -> Result<Vec<organizer::Version>, AppError> {
    access(registry, move |db| organizer::history(db, kind, id)).await
}

#[tauri::command]
pub async fn restore_item_version(
    registry: Registry<'_>,
    kind: organizer::ItemKind,
    id: Uuid,
    version: i64,
) -> Result<(), AppError> {
    access(registry, move |db| {
        organizer::restore_version(db, kind, id, version)
    })
    .await
}

#[tauri::command]
pub async fn list_course_meetings(
    registry: Registry<'_>,
    course: Uuid,
) -> Result<Vec<meetings::Meeting>, AppError> {
    access(registry, move |db| meetings::list(db, course)).await
}

#[tauri::command]
pub async fn save_course_meeting(
    registry: Registry<'_>,
    course: Uuid,
    id: Option<Uuid>,
    input: meetings::MeetingInput,
) -> Result<(), AppError> {
    access(registry, move |db| meetings::save(db, course, id, input)).await
}

#[tauri::command]
pub async fn remove_course_meeting(
    registry: Registry<'_>,
    course: Uuid,
    id: Uuid,
) -> Result<(), AppError> {
    access(registry, move |db| meetings::remove(db, course, id)).await
}

#[tauri::command]
pub async fn change_course_meeting_exception(
    registry: Registry<'_>,
    course: Uuid,
    id: Uuid,
    date: jiff::civil::Date,
    change: meetings::ExceptionChange,
) -> Result<(), AppError> {
    access(registry, move |db| {
        meetings::change_exception(db, course, id, date, change)
    })
    .await
}

#[tauri::command]
pub async fn get_calendar_course_selection(
    registry: Registry<'_>,
) -> Result<meetings::Selection, AppError> {
    access(registry, meetings::selection).await
}

#[tauri::command]
pub async fn change_calendar_course_selection(
    registry: Registry<'_>,
    change: meetings::SelectionChange,
) -> Result<meetings::Selection, AppError> {
    access(registry, move |db| meetings::change_selection(db, change)).await
}

#[tauri::command]
pub async fn list_calendar(
    registry: Registry<'_>,
    project: Option<Uuid>,
    session: Option<Uuid>,
    range: Option<meetings::DateRange>,
) -> Result<Vec<reports::Event>, AppError> {
    access(registry, move |db| {
        reports::calendar(db, project, session, range)
    })
    .await
}

#[tauri::command]
pub async fn get_session_report(
    registry: Registry<'_>,
    session: Uuid,
) -> Result<Vec<reports::CourseReport>, AppError> {
    access(registry, move |db| reports::session_report(db, session)).await
}

#[tauri::command]
pub async fn export_workspace_report(
    app: AppHandle,
    registry: Registry<'_>,
    format: String,
    project: Option<Uuid>,
    session: Option<Uuid>,
) -> Result<bool, AppError> {
    with_store(registry, move |store| {
        let (name, extension, label, content) = match format.as_str() {
            "ics" => (
                "Synapse-calendrier.ics",
                "ics",
                "Calendrier",
                store.access(|db| reports::ics(db, project, session))?,
            ),
            "csv" => (
                "Synapse-releve.csv",
                "csv",
                "Relevé CSV",
                store.access(|db| reports::csv(db, session.ok_or(AppError::WorkspaceMissing)?))?,
            ),
            _ => return Err(AppError::WorkspaceMissing),
        };
        let directory = backup::directory(store)?.join(Uuid::new_v4().to_string());
        std::fs::create_dir(&directory).map_err(|_| AppError::BackupFailed)?;
        let source = directory.join(name);
        let result = (|| {
            std::fs::write(&source, content).map_err(|_| AppError::BackupFailed)?;
            export_file(&app, &source, name, extension, label)
        })();
        let _ = std::fs::remove_file(source);
        let _ = std::fs::remove_dir(directory);
        result
    })
    .await
}
