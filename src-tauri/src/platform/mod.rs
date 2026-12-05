pub mod cloudkit;
pub mod preview;
pub mod reminders;
pub mod services;

use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::domain::AppError;

pub fn database_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("nexus.sqlite3"))
}

pub fn open_repository(app: &AppHandle, url: Url) -> Result<(), AppError> {
    app.opener()
        .open_url(url.to_string(), None::<&str>)
        .map_err(|_| AppError::OpenFailed)
}

pub fn select_attachment(app: &AppHandle) -> Result<Option<PathBuf>, AppError> {
    use tauri_plugin_dialog::DialogExt;

    app.dialog()
        .file()
        .set_title("Joindre un fichier")
        .add_filter("Documents", crate::domain::documents::EXTENSIONS)
        .blocking_pick_file()
        .map(|selected| selected.into_path().map_err(|_| AppError::UnsupportedFile))
        .transpose()
}

pub fn select_model_bundle(app: &AppHandle) -> Result<Option<Vec<PathBuf>>, AppError> {
    use tauri_plugin_dialog::DialogExt;

    app.dialog()
        .file()
        .set_title("Choisir un modèle 3D et ses ressources")
        .blocking_pick_files()
        .map(|paths| {
            paths
                .into_iter()
                .map(|path| path.into_path().map_err(|_| AppError::UnsupportedFile))
                .collect()
        })
        .transpose()
}

pub fn open_attachment(app: &AppHandle, path: &std::path::Path) -> Result<(), AppError> {
    let path = path.to_str().ok_or(AppError::FileOpen)?;
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|_| AppError::FileOpen)
}
