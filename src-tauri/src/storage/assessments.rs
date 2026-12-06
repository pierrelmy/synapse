use jiff::{
    SignedDuration, Timestamp,
    civil::{Date, Time},
    tz::TimeZone,
};
use rusqlite::{Connection, Row, params};
use serde::Serialize;
use uuid::Uuid;

use super::{
    meetings::{DateRange, parse_time},
    storage_error,
};
use crate::domain::{
    AppError,
    grades::{Assessment, AssessmentChange, AssessmentKind},
};

pub(super) fn read(row: &Row<'_>, index: usize) -> rusqlite::Result<Option<Assessment>> {
    let kind = match row.get::<_, Option<String>>(index)?.as_deref() {
        None => return Ok(None),
        Some("exam") => AssessmentKind::Exam,
        Some("submission") => AssessmentKind::Submission,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    Ok(Some(Assessment {
        kind,
        start_time: row.get(index + 1)?,
        time_zone: row.get(index + 2)?,
        reminder_hours: row.get(index + 3)?,
    }))
}

fn local_start(assessment: &Assessment, due: Date) -> Result<Timestamp, AppError> {
    let time = match &assessment.start_time {
        Some(value) => parse_time(value).ok_or(AppError::Validation {
            field: "startTime",
            message: "Indique une heure d’évaluation valide.",
        })?,
        None => Time::new(9, 0, 0, 0).expect("09:00 is valid"),
    };
    let zone = TimeZone::get(&assessment.time_zone).map_err(|_| AppError::Validation {
        field: "timeZone",
        message: "Choisis un fuseau horaire valide.",
    })?;
    zone.to_ambiguous_timestamp(due.to_datetime(time))
        .compatible()
        .map_err(|_| AppError::Validation {
            field: "date",
            message: "La date de cette évaluation est hors limites.",
        })
}

pub fn validate(assessment: &Assessment, due: Option<&str>) -> Result<Timestamp, AppError> {
    let day = due
        .and_then(|day| day.parse().ok())
        .ok_or(AppError::Validation {
            field: "date",
            message: "Indique une date pour placer l’évaluation dans le calendrier.",
        })?;
    if assessment
        .reminder_hours
        .is_some_and(|hours| !(1..=168).contains(&hours))
    {
        return Err(AppError::Validation {
            field: "reminder",
            message: "Choisis un délai de rappel valide.",
        });
    }
    local_start(assessment, day)
}

pub(super) fn save(db: &Connection, grade: &str, change: AssessmentChange) -> Result<(), AppError> {
    match change {
        AssessmentChange::Remove => db.execute("DELETE FROM grade_assessments WHERE grade_id=?1", [grade]),
        AssessmentChange::Set { assessment } => db.execute(
            "INSERT INTO grade_assessments(grade_id,kind,start_time,time_zone,reminder_hours)
             VALUES(?1,?2,?3,?4,?5) ON CONFLICT(grade_id) DO UPDATE SET
             kind=excluded.kind,start_time=excluded.start_time,time_zone=excluded.time_zone,reminder_hours=excluded.reminder_hours",
            params![grade, assessment.kind.as_str(), assessment.start_time, assessment.time_zone, assessment.reminder_hours],
        ),
    }.map_err(storage_error)?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    kind: &'static str,
    pub id: String,
    course_id: String,
    pub course: String,
    pub title: String,
    pub due: Date,
    pub start: Option<Timestamp>,
    pub assessment_kind: AssessmentKind,
    weight: u32,
    scored: bool,
}

pub fn calendar(
    db: &Connection,
    session: Option<Uuid>,
    range: Option<DateRange>,
) -> Result<Vec<Event>, AppError> {
    let mut statement = db.prepare(
        "SELECT g.id,c.id,c.name,g.name,g.date,g.weight,g.score IS NOT NULL,
                a.kind,a.start_time,a.time_zone,a.reminder_hours
         FROM grade_assessments a JOIN grades g ON g.id=a.grade_id JOIN courses c ON c.id=g.course_id
         LEFT JOIN calendar_hidden_courses h ON h.course_id=c.id
         WHERE g.date IS NOT NULL AND (?1 IS NULL OR c.session_id=?1)
           AND (h.course_id IS NULL OR coalesce((SELECT show_all_courses FROM calendar_settings WHERE id=1),1))
           AND (?2 IS NULL OR g.date>=?2) AND (?3 IS NULL OR g.date<=?3)"
    ).map_err(storage_error)?;
    let mut rows = statement
        .query(params![
            session.map(|id| id.to_string()),
            range.map(|r| r.start.to_string()),
            range.map(|r| r.end.to_string())
        ])
        .map_err(storage_error)?;
    let mut events = Vec::new();
    while let Some(row) = rows.next().map_err(storage_error)? {
        let assessment = read(row, 7)
            .map_err(storage_error)?
            .ok_or(AppError::Storage)?;
        let due: String = row.get(4).map_err(storage_error)?;
        let due = due.parse().map_err(|_| AppError::Storage)?;
        events.push(Event {
            kind: "assessment",
            id: row.get(0).map_err(storage_error)?,
            course_id: row.get(1).map_err(storage_error)?,
            course: row.get(2).map_err(storage_error)?,
            title: row.get(3).map_err(storage_error)?,
            due,
            start: assessment
                .start_time
                .is_some()
                .then(|| local_start(&assessment, due))
                .transpose()?,
            assessment_kind: assessment.kind,
            weight: row.get(5).map_err(storage_error)?,
            scored: row.get(6).map_err(storage_error)?,
        });
    }
    Ok(events)
}

pub fn reminder_time(start: Timestamp, hours: u32) -> Result<Timestamp, AppError> {
    start
        .checked_sub(SignedDuration::from_hours(i64::from(hours)))
        .map_err(|_| AppError::ReminderPast)
}

pub fn reminders(db: &Connection) -> Result<Vec<serde_json::Value>, AppError> {
    let mut statement = db.prepare(
        "SELECT g.id,g.name,c.name,g.date,a.kind,a.start_time,a.time_zone,a.reminder_hours
         FROM grade_assessments a JOIN grades g ON g.id=a.grade_id JOIN courses c ON c.id=g.course_id
         LEFT JOIN sessions s ON s.id=c.session_id
         WHERE a.reminder_hours IS NOT NULL AND g.date IS NOT NULL AND g.score IS NULL AND coalesce(s.archived,0)=0"
    ).map_err(storage_error)?;
    let mut rows = statement.query([]).map_err(storage_error)?;
    let mut result = Vec::new();
    while let Some(row) = rows.next().map_err(storage_error)? {
        let assessment = read(row, 4)
            .map_err(storage_error)?
            .ok_or(AppError::Storage)?;
        let date: String = row.get(3).map_err(storage_error)?;
        let timestamp = reminder_time(
            validate(&assessment, Some(&date))?,
            assessment.reminder_hours.ok_or(AppError::Storage)?,
        )?;
        let id: String = row.get(0).map_err(storage_error)?;
        result.push(serde_json::json!({
            "id": format!("assessment-{id}"),
            "title": row.get::<_, String>(1).map_err(storage_error)?,
            "project": row.get::<_, String>(2).map_err(storage_error)?,
            "body": assessment.kind.label(),
            "timestamp": timestamp.as_second(),
        }));
    }
    Ok(result)
}

pub fn saved_reminder(
    db: &Connection,
    course: Uuid,
    grade: Option<Uuid>,
) -> Result<Option<Timestamp>, AppError> {
    let Some(grade) = grade else {
        return Ok(None);
    };
    let mut statement = db
        .prepare(
            "SELECT a.kind,a.start_time,a.time_zone,a.reminder_hours,g.date
         FROM grade_assessments a JOIN grades g ON g.id=a.grade_id
         WHERE g.id=?1 AND g.course_id=?2 AND g.date IS NOT NULL AND g.score IS NULL",
        )
        .map_err(storage_error)?;
    let mut rows = statement
        .query(params![grade.to_string(), course.to_string()])
        .map_err(storage_error)?;
    let Some(row) = rows.next().map_err(storage_error)? else {
        return Ok(None);
    };
    let assessment = read(row, 0)
        .map_err(storage_error)?
        .ok_or(AppError::Storage)?;
    let date: String = row.get(4).map_err(storage_error)?;
    assessment
        .reminder_hours
        .map(|hours| reminder_time(validate(&assessment, Some(&date))?, hours))
        .transpose()
}
