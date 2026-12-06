mod commands;
mod domain;
mod platform;
mod storage;

use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(
            "synapse-media",
            |context, request, responder| {
                let store = Arc::clone(context.app_handle().state::<Arc<storage::Store>>().inner());
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(platform::preview::media(&store, request))
                });
            },
        )
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            let path = platform::database_path(app.handle())?;
            let store = Arc::new(storage::Store::new(path));
            app.manage(Arc::clone(&store));
            tauri::async_runtime::spawn_blocking(move || {
                if storage::attachments::recover(&store).is_err() {
                    eprintln!("Synapse could not reconcile interrupted imports at startup.");
                }
                let _ = platform::reminders::refresh(&store);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_projects,
            commands::get_project,
            commands::create_project,
            commands::update_project,
            commands::open_project_repository,
            commands::get_preferences,
            commands::update_preferences,
            commands::get_grade_sort,
            commands::set_grade_sort,
            commands::get_planning_view,
            commands::set_planning_view,
            commands::list_documents,
            commands::get_document,
            commands::create_note,
            commands::update_document,
            commands::import_attachment,
            commands::open_attachment,
            commands::import_model_bundle,
            commands::attachment_size,
            commands::read_attachment,
            commands::preview_attachment,
            commands::get_planning,
            commands::save_task,
            commands::save_milestone,
            commands::set_task_milestone,
            commands::set_task_status,
            commands::set_milestone_status,
            commands::get_icloud_status,
            commands::list_courses,
            commands::get_course,
            commands::save_course,
            commands::remove_course,
            commands::save_grade,
            commands::remove_grade,
            commands::list_grade_scenarios,
            commands::save_grade_scenario,
            commands::remove_grade_scenario,
            commands::workspace_deadlines,
            commands::search_workspace,
            commands::list_sessions,
            commands::save_session,
            commands::assign_session,
            commands::set_reminder,
            commands::cloud_status,
            commands::cloud_enable,
            commands::cloud_sync,
            commands::cloud_resolve,
            commands::export_backup,
            commands::inspect_backup,
            commands::discard_backup,
            commands::restore_backup,
            commands::list_inbox,
            commands::quick_capture,
            commands::file_capture,
            commands::list_trash,
            commands::set_item_trash,
            commands::list_dependencies,
            commands::set_dependency,
            commands::list_course_letters,
            commands::save_course_letters,
            commands::list_item_history,
            commands::restore_item_version,
            commands::list_course_meetings,
            commands::save_course_meeting,
            commands::remove_course_meeting,
            commands::change_course_meeting_exception,
            commands::get_calendar_course_selection,
            commands::change_calendar_course_selection,
            commands::list_calendar,
            commands::get_session_report,
            commands::export_workspace_report,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Synapse");
}
