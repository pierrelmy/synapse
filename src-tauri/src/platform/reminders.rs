use std::sync::Mutex;

use serde_json::json;
use uuid::Uuid;

use super::services;
use crate::{
    domain::AppError,
    storage::{
        Store, assessments,
        workspace::{self, ReminderKind},
    },
};

static GATE: Mutex<()> = Mutex::new(());

fn error(code: String) -> AppError {
    match code.as_str() {
        "notifications_denied" => AppError::NotificationsDenied,
        "reminder_past" => AppError::ReminderPast,
        _ => AppError::NotificationsUnavailable,
    }
}

fn schedule(store: &Store) -> Result<u32, AppError> {
    let mut reminders = store
        .access(workspace::deadlines)?
        .into_iter()
        .filter_map(|entry| {
            Some(json!({
                "id": format!("{}-{}", entry.kind, entry.id),
                "title": entry.title, "project": entry.project, "due": entry.due,
                "days": entry.reminder?,
            }))
        })
        .collect::<Vec<_>>();
    reminders.extend(store.access(assessments::reminders)?);
    services::invoke(json!({"operation":"reminders","reminders":reminders}))
        .map_err(error)?
        .scheduled
        .ok_or(AppError::NotificationsUnavailable)
}

pub fn authorize_assessment(time: jiff::Timestamp) -> Result<(), AppError> {
    let _gate = GATE.lock().map_err(|_| AppError::Storage)?;
    if time <= jiff::Timestamp::now() {
        return Err(AppError::ReminderPast);
    }
    services::invoke(json!({"operation":"authorize_reminders"})).map_err(error)?;
    Ok(())
}

pub fn refresh(store: &Store) -> Result<u32, AppError> {
    let _gate = GATE.lock().map_err(|_| AppError::Storage)?;
    schedule(store)
}

pub fn set(
    store: &Store,
    kind: ReminderKind,
    id: Uuid,
    days: Option<u32>,
) -> Result<u32, AppError> {
    let _gate = GATE.lock().map_err(|_| AppError::Storage)?;
    if let Some(days) = days {
        if days > 30 {
            return Err(AppError::Validation {
                field: "reminder",
                message: "Choisis entre 0 et 30 jours.",
            });
        }
        let entry = store
            .access(workspace::deadlines)?
            .into_iter()
            .find(|entry| entry.id == id.to_string() && entry.kind == kind.as_str())
            .ok_or(AppError::WorkspaceMissing)?;
        services::invoke(json!({"operation":"validate_reminder","reminders":[{
            "id": entry.id, "due": entry.due, "title":entry.title, "project":entry.project, "days":days,
        }]})).map_err(error)?;
        services::invoke(json!({"operation":"authorize_reminders"})).map_err(error)?;
    }
    store.access(|db| workspace::set_reminder(db, kind, id, days))?;
    schedule(store)
}
