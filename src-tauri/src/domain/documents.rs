use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::AppError;

pub const EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "csv", "tsv", "xlsx", "xls", "ods", "pdf", "docx", "odt", "pptx",
    "png", "webp", "gif", "svg", "jpg", "jpeg", "avif", "bmp", "tiff", "tif", "heic", "heif",
    "mp4", "webm", "m4v", "mov", "mp3", "wav", "m4a", "aac", "flac", "ogg", "oga", "opus", "aiff",
    "aif", "json", "yaml", "yml", "log", "sql", "gltf", "glb", "stl", "obj", "zip",
];

pub fn media_type(extension: &str) -> Option<&'static str> {
    Some(match extension {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "aiff" | "aif" => "audio/aiff",
        _ => return None,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSummary {
    pub id: String,
    pub title: String,
    pub tags: Vec<String>,
    pub original_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Document {
    #[serde(flatten)]
    pub summary: DocumentSummary,
    pub markdown: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DocumentInput {
    pub title: String,
    pub tags: Vec<String>,
    pub markdown: Option<String>,
}

impl DocumentInput {
    pub fn validate(mut self) -> Result<Self, AppError> {
        self.title = self.title.trim().to_owned();
        if self.title.is_empty()
            || self.title.chars().count() > 160
            || self.title.chars().any(char::is_control)
        {
            return Err(AppError::Validation {
                field: "title",
                message: "Saisis un titre de 1 à 160 caractères.",
            });
        }
        self.tags = self
            .tags
            .into_iter()
            .map(|tag| tag.trim().to_owned())
            .filter(|tag| !tag.is_empty())
            .collect();
        if self.tags.len() > 20
            || self.tags.iter().any(|tag| {
                tag.chars().count() > 40 || tag.contains(',') || tag.chars().any(char::is_control)
            })
        {
            return Err(AppError::Validation {
                field: "tags",
                message: "Ajoute jusqu’à 20 tags de 40 caractères au maximum, séparés par des virgules.",
            });
        }
        if self
            .markdown
            .as_ref()
            .is_some_and(|text| text.len() > 1_000_000)
        {
            return Err(AppError::Validation {
                field: "markdown",
                message: "Le contenu de la note dépasse 1 Mo.",
            });
        }
        Ok(self)
    }
}

pub struct AttachmentKey {
    pub id: Uuid,
    pub extension: String,
}

impl AttachmentKey {
    pub fn new(id: Uuid, extension: String) -> Result<Self, AppError> {
        if !EXTENSIONS.contains(&extension.as_str()) {
            return Err(AppError::UnsupportedFile);
        }
        Ok(Self { id, extension })
    }

    pub fn filename(&self) -> String {
        format!("{}.{}", self.id, self.extension)
    }

    pub fn staging_name(&self) -> String {
        format!("{}.part", self.id)
    }
}
