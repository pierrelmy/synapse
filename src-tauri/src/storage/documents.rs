use rusqlite::{Connection, OptionalExtension, Row, params};
use uuid::Uuid;

use super::{get_project, storage_error};
use crate::domain::{
    AppError,
    documents::{AttachmentKey, Document, DocumentInput, DocumentSummary},
};

const SUMMARY: &str = "
    d.id, d.title, d.original_name,
    (SELECT json_group_array(t.label ORDER BY t.key)
       FROM document_tags dt JOIN tags t
         ON t.project_id = dt.project_id AND t.key = dt.tag_key
       WHERE dt.project_id = d.project_id AND dt.document_id = d.id)";

fn summary(row: &Row<'_>) -> rusqlite::Result<DocumentSummary> {
    let tags: String = row.get(3)?;
    Ok(DocumentSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        original_name: row.get(2)?,
        tags: serde_json::from_str(&tags).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                3,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
    })
}

pub fn list(connection: &Connection, project: Uuid) -> Result<Vec<DocumentSummary>, AppError> {
    get_project(connection, project)?;
    let mut statement = connection
        .prepare(&format!(
            "SELECT {SUMMARY} FROM active_documents d WHERE d.project_id = ?1 AND d.state = 'ready'
         ORDER BY d.title COLLATE NOCASE, d.id"
        ))
        .map_err(storage_error)?;
    let rows = statement
        .query_map([project.to_string()], summary)
        .map_err(storage_error)?;
    rows.collect::<Result<_, _>>().map_err(storage_error)
}

pub fn get(connection: &Connection, project: Uuid, id: Uuid) -> Result<Document, AppError> {
    connection
        .query_row(
            &format!(
                "SELECT {SUMMARY}, d.markdown FROM active_documents d
                  WHERE d.project_id = ?1 AND d.id = ?2 AND d.state = 'ready'"
            ),
            params![project.to_string(), id.to_string()],
            |row| {
                Ok(Document {
                    summary: summary(row)?,
                    markdown: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::DocumentMissing)
}

fn save_tags(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
    tags: Vec<String>,
) -> Result<(), AppError> {
    let project = project.to_string();
    let id = id.to_string();
    connection
        .execute(
            "DELETE FROM document_tags WHERE project_id = ?1 AND document_id = ?2",
            params![project, id],
        )
        .map_err(storage_error)?;
    for label in tags {
        let key = label.to_lowercase();
        connection.execute(
            "INSERT INTO tags (project_id, key, label) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING",
            params![project, key, label],
        ).map_err(storage_error)?;
        connection
            .execute(
                "INSERT INTO document_tags (project_id, document_id, tag_key) VALUES (?1, ?2, ?3)
             ON CONFLICT DO NOTHING",
                params![project, id, key],
            )
            .map_err(storage_error)?;
    }
    connection
        .execute(
            "DELETE FROM tags WHERE project_id = ?1 AND NOT EXISTS (
            SELECT 1 FROM document_tags WHERE document_tags.project_id = tags.project_id
            AND document_tags.tag_key = tags.key)",
            [&project],
        )
        .map_err(storage_error)?;
    Ok(())
}

pub fn create_note(
    connection: &Connection,
    project: Uuid,
    input: DocumentInput,
) -> Result<Document, AppError> {
    let id = Uuid::new_v4();
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    get_project(&transaction, project)?;
    transaction
        .execute(
            "INSERT INTO documents (id, project_id, title, kind, markdown, state)
         VALUES (?1, ?2, ?3, 'note', ?4, 'ready')",
            params![
                id.to_string(),
                project.to_string(),
                input.title,
                input.markdown.unwrap_or_default()
            ],
        )
        .map_err(storage_error)?;
    save_tags(&transaction, project, id, input.tags)?;
    let document = get(&transaction, project, id)?;
    transaction.commit().map_err(storage_error)?;
    Ok(document)
}

pub fn update(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
    input: DocumentInput,
) -> Result<Document, AppError> {
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    let count = transaction
        .execute(
            "UPDATE documents
         SET title = ?3, markdown = CASE WHEN kind = 'note' THEN COALESCE(?4, markdown) END
         WHERE project_id = ?1 AND id = ?2 AND state = 'ready'",
            params![
                project.to_string(),
                id.to_string(),
                input.title,
                input.markdown
            ],
        )
        .map_err(storage_error)?;
    if count == 0 {
        return Err(AppError::DocumentMissing);
    }
    save_tags(&transaction, project, id, input.tags)?;
    let document = get(&transaction, project, id)?;
    transaction.commit().map_err(storage_error)?;
    Ok(document)
}

pub fn begin_import(
    connection: &Connection,
    project: Uuid,
    key: &AttachmentKey,
    title: &str,
    original: &str,
) -> Result<(), AppError> {
    get_project(connection, project)?;
    connection
        .execute(
            "INSERT INTO documents (id, project_id, title, kind, original_name, extension, state)
         VALUES (?1, ?2, ?3, 'attachment', ?4, ?5, 'pending')",
            params![
                key.id.to_string(),
                project.to_string(),
                title,
                original,
                key.extension
            ],
        )
        .map_err(storage_error)?;
    Ok(())
}

pub fn finish_import(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
) -> Result<Document, AppError> {
    let transaction = connection.unchecked_transaction().map_err(storage_error)?;
    let count = transaction.execute(
        "UPDATE documents SET state = 'ready' WHERE project_id = ?1 AND id = ?2 AND state = 'pending'",
        params![project.to_string(), id.to_string()],
    ).map_err(storage_error)?;
    if count == 0 {
        return Err(AppError::DocumentMissing);
    }
    let document = get(&transaction, project, id)?;
    transaction.commit().map_err(storage_error)?;
    Ok(document)
}

pub fn key_for_ready_file(
    connection: &Connection,
    project: Uuid,
    id: Uuid,
) -> Result<AttachmentKey, AppError> {
    let extension = connection
        .query_row(
            "SELECT extension FROM active_documents WHERE project_id = ?1 AND id = ?2
         AND kind = 'attachment' AND state = 'ready'",
            params![project.to_string(), id.to_string()],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::DocumentMissing)?;
    AttachmentKey::new(id, extension)
}

pub fn pending_imports(connection: &Connection) -> Result<Vec<AttachmentKey>, AppError> {
    let mut statement = connection
        .prepare("SELECT id, extension FROM documents WHERE state = 'pending'")
        .map_err(storage_error)?;
    let rows = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get(1)?)))
        .map_err(storage_error)?;
    rows.map(|row| {
        let (id, extension) = row.map_err(storage_error)?;
        AttachmentKey::new(
            Uuid::parse_str(&id).map_err(|_| AppError::Storage)?,
            extension,
        )
    })
    .collect()
}

pub fn discard_pending(connection: &Connection, id: Uuid) -> Result<(), AppError> {
    connection
        .execute(
            "DELETE FROM documents WHERE id = ?1 AND state = 'pending'",
            [id.to_string()],
        )
        .map_err(storage_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{domain::ProjectInput, storage};

    #[test]
    fn migrates_existing_projects_and_edits_notes_with_project_local_tags() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(include_str!("../../migrations/001_local_registry.sql"))
            .unwrap();
        connection.pragma_update(None, "user_version", 1).unwrap();
        let project = Uuid::new_v4();
        connection
            .execute(
                "INSERT INTO projects (id, name, description) VALUES (?1, 'Existing', '')",
                [project.to_string()],
            )
            .unwrap();
        storage::initialize(&mut connection).unwrap();
        assert!(get_project(&connection, project).unwrap().accent.is_none());

        let note = create_note(
            &connection,
            project,
            DocumentInput {
                title: "Plan".into(),
                tags: vec!["Cours".into(), "cours".into()],
                markdown: Some("# Plan".into()),
            },
        )
        .unwrap();
        let id = Uuid::parse_str(&note.summary.id).unwrap();
        assert_eq!(list(&connection, project).unwrap()[0].tags, ["Cours"]);
        let revised = update(
            &connection,
            project,
            id,
            DocumentInput {
                title: "Plan de session".into(),
                tags: vec!["Remise".into()],
                markdown: Some("## Travail".into()),
            },
        )
        .unwrap();
        assert_eq!(revised.summary.tags, ["Remise"]);
        assert_eq!(revised.markdown.as_deref(), Some("## Travail"));

        let other = storage::create_project(
            &connection,
            ProjectInput {
                name: "Autre projet".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap();
        let other = Uuid::parse_str(&other.id).unwrap();
        assert!(matches!(
            get(&connection, other, id),
            Err(AppError::DocumentMissing)
        ));
        assert!(list(&connection, other).unwrap().is_empty());
    }
}
