use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{AppError, planning::validate_date};

pub const FULL_PERCENT: u32 = 10000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseInput {
    pub name: String,
    pub pass_threshold: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Course {
    pub id: String,
    pub name: String,
    pub pass_threshold: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseProgress {
    pub assigned_weight: u32,
    pub scored_weight: u32,
    /// Sum of score × weight, with both factors in hundredths of a percent.
    pub earned: u32,
    pub scored_count: u32,
    pub pending_count: u32,
}

#[derive(Serialize)]
pub struct CourseSummary {
    #[serde(flatten)]
    pub course: Course,
    pub progress: CourseProgress,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case", tag = "kind", content = "id")]
pub enum Target {
    Project(Uuid),
    Milestone(Uuid),
    Task(Uuid),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GradeInput {
    pub points: Option<GradePoints>,
    pub name: String,
    pub date: Option<String>,
    pub score: Option<u32>,
    pub weight: u32,
    pub target: Option<Target>,
}

#[derive(Serialize, Deserialize)]
pub struct GradePoints {
    pub earned: u32,
    pub max: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    Project,
    Milestone,
    Task,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradeLink {
    pub kind: TargetKind,
    pub id: String,
    pub project_id: String,
    pub title: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AssessmentKind {
    Exam,
    Submission,
}

impl AssessmentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exam => "exam",
            Self::Submission => "submission",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Exam => "Examen",
            Self::Submission => "Remise",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    pub kind: AssessmentKind,
    pub start_time: Option<String>,
    pub time_zone: String,
    pub reminder_hours: Option<u32>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AssessmentChange {
    Set { assessment: Assessment },
    Remove,
}

#[derive(Serialize)]
pub struct Grade {
    pub points: Option<GradePoints>,
    pub id: String,
    pub name: String,
    pub date: Option<String>,
    pub score: Option<u32>,
    pub weight: u32,
    pub link: Option<GradeLink>,
    pub assessment: Option<Assessment>,
}

#[derive(Serialize)]
pub struct CourseDetail {
    pub course: CourseSummary,
    pub grades: Vec<Grade>,
}

impl CourseInput {
    pub fn validate(mut self) -> Result<Self, AppError> {
        self.name = validate_name(&self.name)?;
        validate_percent(self.pass_threshold, "passThreshold")?;
        Ok(self)
    }
}

impl GradeInput {
    pub fn validate(mut self) -> Result<Self, AppError> {
        self.name = validate_name(&self.name)?;
        if let Some(date) = &self.date {
            validate_date(date, "date")?;
        }
        if let Some(points) = &self.points {
            if points.max == 0 || points.max > 1_000_000 || points.earned > points.max {
                return Err(AppError::Validation {
                    field: "score",
                    message: "Les points obtenus doivent être compris entre zéro et le maximum.",
                });
            }
            self.score = Some(
                ((u64::from(points.earned) * 10_000 + u64::from(points.max / 2))
                    / u64::from(points.max)) as u32,
            );
        }
        validate_percent(self.score, "score")?;
        validate_percent(Some(self.weight), "weight")?;
        Ok(self)
    }
}

pub(crate) fn validate_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 160 || name.chars().any(char::is_control) {
        return Err(AppError::Validation {
            field: "name",
            message: "Saisis un nom de 1 à 160 caractères.",
        });
    }
    Ok(name.to_owned())
}

pub(crate) fn validate_percent(value: Option<u32>, field: &'static str) -> Result<(), AppError> {
    if value.is_some_and(|value| value > FULL_PERCENT) {
        return Err(AppError::Validation {
            field,
            message: "Saisis un pourcentage entre 0 et 100.",
        });
    }
    Ok(())
}
