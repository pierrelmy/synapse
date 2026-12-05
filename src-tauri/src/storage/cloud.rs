use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    Store, storage_error,
    sync::{self, Kind, PendingReason},
};
use crate::{domain::AppError, platform::services};

pub(super) static GATE: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    kind: Kind,
    id: Uuid,
    local: Option<Value>,
    remote: Option<Value>,
    version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    bound: bool,
    pending: u32,
    blocked: usize,
    conflicts: Vec<Conflict>,
    last_sync: Option<i64>,
    received: bool,
}

impl Status {
    pub fn enabled(&self) -> bool {
        self.enabled
    }
}

pub fn status(db: &Connection) -> Result<Status, AppError> {
    let (enabled, bound, last_sync) = db
        .query_row(
            "SELECT enabled, scope IS NOT NULL, last_sync FROM cloud_settings WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(storage_error)?;
    let pending = db
        .query_row("SELECT count(*) FROM sync_outbox", [], |row| row.get(0))
        .map_err(storage_error)?;
    let mut conflicts = Vec::new();
    let mut blocked = 0;
    for entry in sync::pending_downloads(db).map_err(storage_error)? {
        if entry.reason != PendingReason::LocalChange {
            blocked += 1;
            continue;
        }
        let record = entry.change.record;
        let version = entry.change.remote_version;
        let local: Option<String> = db
            .query_row(
                "SELECT payload FROM sync_registry WHERE kind=?1 AND id=?2",
                params![record.kind.as_str(), record.id.to_string()],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage_error)?;
        conflicts.push(Conflict {
            kind: record.kind,
            id: record.id,
            local: local
                .map(|value| serde_json::from_str(&value))
                .transpose()
                .map_err(|_| AppError::Storage)?,
            remote: record.payload,
            version,
        });
    }
    Ok(Status {
        enabled,
        bound,
        pending,
        blocked,
        conflicts,
        last_sync,
        received: false,
    })
}

pub fn set_enabled(store: &Store, enabled: bool) -> Result<(), AppError> {
    let _gate = GATE.lock().map_err(|_| AppError::Storage)?;
    let scope = if enabled {
        Some(
            services::invoke(json!({"operation":"cloud_identity"}))
                .map_err(cloud_error)?
                .scope
                .ok_or(AppError::CloudUnavailable)?,
        )
    } else {
        None
    };
    store.access(|db| {
        let changed = db
            .execute(
                "UPDATE cloud_settings SET enabled=?1, scope=coalesce(scope,?2)
             WHERE id=1 AND (NOT ?1 OR scope IS NULL OR scope=?2)",
                params![enabled, scope],
            )
            .map_err(storage_error)?;
        if changed == 0 {
            return Err(AppError::CloudAccountChanged);
        }
        Ok(())
    })
}

pub fn resolve(
    store: &Store,
    kind: Kind,
    id: Uuid,
    version: &str,
    keep_local: bool,
) -> Result<(), AppError> {
    let _gate = GATE.lock().map_err(|_| AppError::Storage)?;
    store.access(|db| {
        if !sync::resolve(db, kind, id, version, keep_local).map_err(storage_error)? {
            return Err(AppError::WorkspaceMissing);
        }
        Ok(())
    })
}

fn cloud_error(error: String) -> AppError {
    match error.as_str() {
        "account_changed" => AppError::CloudAccountChanged,
        "cursor_expired" => AppError::CloudCursorExpired,
        _ => AppError::CloudUnavailable,
    }
}

pub fn tick(store: &Store) -> Result<Status, AppError> {
    let _gate = match GATE.try_lock() {
        Ok(gate) => gate,
        Err(std::sync::TryLockError::WouldBlock) => return store.access(status),
        Err(_) => return Err(AppError::Storage),
    };
    let identity = store.access(|db| {
        db.query_row(
            "SELECT scope, device FROM cloud_settings WHERE enabled=1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(storage_error)
    })?;
    let Some((scope, device)) = identity else {
        return store.access(status);
    };

    // Bound the work per foreground tick. The next tick resumes from the durable cursor.
    let mut received = false;
    for _ in 0..4 {
        let previous = store.access(|db| sync::cursor(db).map_err(storage_error))?;
        let pull =
            services::invoke(json!({"operation":"cloud_pull","scope":scope,"cursor":previous}))
                .map_err(cloud_error)?;
        let cursor = pull.cursor.ok_or(AppError::CloudUnavailable)?;
        let mut changes = Vec::new();
        let mut echoes = Vec::new();
        for change in pull.changes.ok_or(AppError::CloudUnavailable)? {
            let record: sync::Record =
                serde_json::from_str(&change.record).map_err(|_| AppError::CloudUnavailable)?;
            if let Some(revision) = change.revision
                && change.device.as_deref() == Some(&device)
            {
                echoes.push((record, change.version, revision));
            } else {
                changes.push(sync::Download {
                    record,
                    remote_version: change.version,
                });
            }
        }
        if previous.as_deref() != Some(&cursor) {
            received |= !changes.is_empty();
            store.access(|db| {
                sync::receive_with_echoes(db, previous.as_deref(), &cursor, &changes, &echoes)
                    .map_err(storage_error)
            })?;
        } else if !changes.is_empty() || !echoes.is_empty() || pull.more == Some(true) {
            return Err(AppError::CloudUnavailable);
        }
        if pull.more != Some(true) {
            break;
        }
    }

    for upload in store.access(|db| sync::uploads(db, 10).map_err(storage_error))? {
        let record = serde_json::to_string(&upload.record).map_err(|_| AppError::Storage)?;
        let name = format!("{}-{}", upload.record.kind.as_str(), upload.record.id);
        let push = services::invoke(json!({
            "operation":"cloud_push", "scope":scope,"device":device,"recordName":name,
            "record":record,"baseVersion":upload.base_version,"revision":upload.revision,
        }));
        let response = match push {
            Ok(response) => response,
            Err(error) if error == "conflict" => continue, // The next pull obtains the competing version.
            Err(error) => return Err(cloud_error(error)),
        };
        let version = response.version.ok_or(AppError::CloudUnavailable)?;
        store.access(|db| {
            sync::acknowledge(db, &upload, &version)
                .map(|_| ())
                .map_err(storage_error)
        })?;
    }
    store.access(|db| {
        db.execute(
            "UPDATE cloud_settings SET last_sync=unixepoch() WHERE id=1",
            [],
        )
        .map_err(storage_error)?;
        let mut state = status(db)?;
        state.received = received;
        Ok(state)
    })
}
