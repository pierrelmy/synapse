use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Todo,
    InProgress,
    Done,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::Done => "done",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "todo" => Some(Self::Todo),
            "in_progress" => Some(Self::InProgress),
            "done" => Some(Self::Done),
            _ => None,
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DueSource {
    Manual,
    Milestone,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub status: Status,
    pub parent_id: Option<String>,
    pub milestone_id: Option<String>,
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    pub effective_due_date: Option<String>,
    pub due_source: Option<DueSource>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub id: String,
    pub title: String,
    pub status: Status,
    pub due_date: String,
    pub task_count: u32,
    pub completed_count: u32,
}

#[derive(Debug, Serialize)]
pub struct Planning {
    pub tasks: Vec<Task>,
    pub milestones: Vec<Milestone>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub title: String,
    pub status: Status,
    pub parent_id: Option<Uuid>,
    pub milestone_id: Option<Uuid>,
    pub start_date: Option<String>,
    pub due_date: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MilestoneInput {
    pub title: String,
    pub status: Status,
    pub due_date: String,
}

impl TaskInput {
    pub fn validate(mut self) -> Result<Self, AppError> {
        self.title = validate_title(&self.title)?;
        if let Some(date) = &self.start_date {
            validate_date(date, "startDate")?;
        }
        if let Some(date) = &self.due_date {
            validate_date(date, "dueDate")?;
            if self.start_date.as_ref().is_some_and(|start| start > date) {
                return Err(AppError::Validation {
                    field: "dueDate",
                    message: "L’échéance propre doit être à la date de début ou après.",
                });
            }
        }
        Ok(self)
    }
}

impl MilestoneInput {
    pub fn validate(mut self) -> Result<Self, AppError> {
        self.title = validate_title(&self.title)?;
        validate_date(&self.due_date, "dueDate")?;
        Ok(self)
    }
}

fn validate_title(title: &str) -> Result<String, AppError> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 || title.chars().any(char::is_control) {
        return Err(AppError::Validation {
            field: "title",
            message: "Saisis un titre de 1 à 160 caractères.",
        });
    }
    Ok(title.to_owned())
}

pub(crate) fn validate_date(date: &str, field: &'static str) -> Result<(), AppError> {
    let error = AppError::Validation {
        field,
        message: "Saisis une date valide avec une année sur quatre chiffres.",
    };
    let digits = date.as_bytes();
    if digits.len() != 10
        || !digits.iter().enumerate().all(|(index, digit)| {
            if index == 4 || index == 7 {
                *digit == b'-'
            } else {
                digit.is_ascii_digit()
            }
        })
    {
        return Err(error);
    }
    let year = date[..4].parse::<i32>().ok().filter(|year| *year > 0);
    let month = date[5..7]
        .parse::<u8>()
        .ok()
        .and_then(|month| time::Month::try_from(month).ok());
    let day = date[8..].parse::<u8>().ok();
    if let (Some(year), Some(month), Some(day)) = (year, month, day)
        && time::Date::from_calendar_date(year, month, day).is_ok()
    {
        return Ok(());
    }
    Err(error)
}

pub fn resolve_due_date(
    manual: &Option<String>,
    milestone: Option<String>,
) -> (Option<String>, Option<DueSource>) {
    if let Some(date) = manual {
        (Some(date.clone()), Some(DueSource::Manual))
    } else if let Some(date) = milestone {
        (Some(date), Some(DueSource::Milestone))
    } else {
        (None, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_real_calendar_dates() {
        assert!(validate_date("2028-02-29", "dueDate").is_ok());
        for date in [
            "2027-02-29",
            "2026-04-31",
            "0000-01-01",
            "2026-1-01",
            "2026-01-00",
        ] {
            assert!(validate_date(date, "dueDate").is_err(), "{date}");
        }
    }
}
