pub mod documents;
pub mod grades;
pub mod planning;

use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case", tag = "code")]
pub enum AppError {
    Validation {
        field: &'static str,
        message: &'static str,
    },
    NotFound,
    Storage,
    OpenFailed,
    DocumentMissing,
    PlanningMissing,
    CourseMissing,
    WorkspaceMissing,
    BackupInvalid,
    BackupFailed,
    NotificationsDenied,
    NotificationsUnavailable,
    ReminderPast,
    CloudUnavailable,
    CloudAccountChanged,
    CloudCursorExpired,
    GradeMissing,
    FileMissing,
    FileCopy,
    FileOpen,
    UnsupportedFile,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String,
    pub description: String,
    pub repository_url: Option<String>,
    pub accent: Option<Accent>,
}

impl ProjectInput {
    pub fn validate(self) -> Result<Self, AppError> {
        let name = self.name.trim();
        let description = self.description.trim();

        if name.is_empty() || name.chars().count() > 120 {
            return Err(AppError::Validation {
                field: "name",
                message: "Saisis un nom de 1 à 120 caractères.",
            });
        }
        if description.chars().count() > 4000 {
            return Err(AppError::Validation {
                field: "description",
                message: "La description est limitée à 4 000 caractères.",
            });
        }

        let repository_url = self
            .repository_url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(parse_repository_url)
            .transpose()?
            .map(String::from);

        Ok(Self {
            name: name.to_owned(),
            description: description.to_owned(),
            repository_url,
            accent: self.accent,
        })
    }
}

pub fn parse_repository_url(value: &str) -> Result<Url, AppError> {
    let invalid = || AppError::Validation {
        field: "repositoryUrl",
        message: "Saisis un lien HTTPS vers un dépôt GitHub ou GitLab, sans identifiants ni paramètres.",
    };
    if value.len() > 2048
        || !value.starts_with("https://")
        || value
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control() || ch == '\\')
    {
        return Err(invalid());
    }
    let url = Url::parse(value).map_err(|_| invalid())?;
    let segments = url.path().trim_matches('/').split('/').collect::<Vec<_>>();
    let valid_path = match url.host_str() {
        Some("github.com") => segments.len() == 2,
        Some("gitlab.com") => segments.len() >= 2,
        _ => false,
    } && segments.iter().all(|segment| {
        !segment.is_empty()
            && segment
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_' | b'.'))
    });

    if !valid_path
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(invalid());
    }
    Ok(url)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: String,
    pub repository_url: Option<String>,
    pub accent: Option<Accent>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Accent {
    Iris,
    Blue,
    Jade,
    Copper,
}

impl Accent {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Iris => "iris",
            Self::Blue => "blue",
            Self::Jade => "jade",
            Self::Copper => "copper",
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub theme: Theme,
    pub accent: Accent,
    #[serde(default)]
    pub date_time: DateTimePreferences,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DateTimePreferences {
    pub date_format: DateFormat,
    pub hour_format: HourFormat,
    pub time_zone: Option<String>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DateFormat {
    #[default]
    Local,
    Ymd,
    Dmy,
    Mdy,
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub enum HourFormat {
    #[serde(rename = "12h")]
    Twelve,
    #[default]
    #[serde(rename = "24h")]
    TwentyFour,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_project_links_on_both_hosts() {
        for url in [
            "https://github.com/tauri-apps/tauri",
            "https://gitlab.com/group/sub-group/project/",
        ] {
            assert_eq!(parse_repository_url(url).unwrap().as_str(), url);
        }
    }

    #[test]
    fn rejects_links_outside_the_repository_scope() {
        for url in [
            "http://github.com/o/r",
            "https://github.com",
            "https://github.com/o/r/issues",
            "https://github.com/o/r?token=abc",
            "https://github.com.evil.example/o/r",
            "https://example.net@github.com/o/r",
            "https://github.com:444/o/r",
            "https://gitlab.com/a/%2f/b",
            "https://gitlab.com/a//b",
            "file:///tmp/anything",
        ] {
            assert!(parse_repository_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn validates_name_and_normalizes_optional_fields() {
        let result = ProjectInput {
            name: "  Session  ".into(),
            description: "  Projet  ".into(),
            repository_url: Some(" ".into()),
            accent: None,
        }
        .validate()
        .unwrap();
        assert_eq!(result.name, "Session");
        assert_eq!(result.description, "Projet");
        assert!(result.repository_url.is_none());
        assert!(
            ProjectInput {
                name: " ".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            }
            .validate()
            .is_err()
        );
    }
}
