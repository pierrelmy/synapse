use jiff::{
    ToSpan,
    civil::{Date, Time},
    tz::TimeZone,
};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::storage_error;
use crate::domain::AppError;

const COLUMNS: &str =
    "id,start_date,end_date,start_time,end_time,time_zone,format,interval_weeks,weekdays";

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Format {
    #[default]
    InPerson,
    Remote,
    Hybrid,
}

impl Format {
    fn as_str(self) -> &'static str {
        match self {
            Self::InPerson => "in_person",
            Self::Remote => "remote",
            Self::Hybrid => "hybrid",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::InPerson => "Présentiel",
            Self::Remote => "Distanciel",
            Self::Hybrid => "Hybride",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingInput {
    start_date: Date,
    end_date: Date,
    start_time: String,
    end_time: String,
    time_zone: String,
    #[serde(default)]
    format: Format,
    interval_weeks: u16,
    weekdays: Vec<u8>,
}

#[derive(Serialize)]
pub struct Meeting {
    id: String,
    #[serde(flatten)]
    input: MeetingInput,
    exceptions: Vec<MeetingException>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingException {
    original_date: Date,
    #[serde(flatten)]
    moved: Option<MeetingSlot>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingSlot {
    pub date: Date,
    pub start_time: String,
    pub end_time: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ExceptionChange {
    Cancel,
    Move { slot: MeetingSlot },
    Restore,
    CancelFuture,
    MoveFuture { input: MeetingInput },
}

#[derive(Clone, Copy, Deserialize)]
pub struct DateRange {
    pub start: Date,
    pub end: Date,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub id: String,
    kind: &'static str,
    course_id: String,
    meeting_id: String,
    original_date: Date,
    pub title: String,
    due: Date,
    start_time: String,
    end_time: String,
    time_zone: String,
    pub format: Format,
    pub start: jiff::Timestamp,
    pub end: jiff::Timestamp,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    show_all: bool,
    hidden: Vec<String>,
    view: String,
    session_id: Option<String>,
    project_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CalendarView {
    Month,
    Week,
    Day,
}

impl CalendarView {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Month => "month",
            Self::Week => "week",
            Self::Day => "day",
        }
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SelectionChange {
    Mode {
        show_all: bool,
    },
    Course {
        course_id: Uuid,
        visible: bool,
    },
    View {
        view: CalendarView,
    },
    Filters {
        session_id: Option<Uuid>,
        project_id: Option<Uuid>,
    },
}

fn validation(field: &'static str, message: &'static str) -> AppError {
    AppError::Validation { field, message }
}

pub(super) fn parse_time(value: &str) -> Option<Time> {
    (value.len() == 5)
        .then(|| value.parse::<Time>().ok())
        .flatten()
        .filter(|time| time.strftime("%H:%M").to_string() == value)
}

fn weekday(date: Date) -> i32 {
    i32::from(date.weekday().to_monday_zero_offset())
}

fn occurrence_dates(
    input: &MeetingInput,
    range: Option<DateRange>,
) -> impl Iterator<Item = Date> + '_ {
    let first = range.map_or(input.start_date, |range| input.start_date.max(range.start));
    let last = range.map_or(input.end_date, |range| input.end_date.min(range.end));
    first
        .series(1.day())
        .take_while(move |date| *date <= last)
        .filter(move |date| {
            if input.interval_weeks == 0 {
                return *date == input.start_date;
            }
            let days = input.start_date.duration_until(*date).as_secs() / 86_400;
            let week = (days + i64::from(weekday(input.start_date))) / 7;
            week % i64::from(input.interval_weeks) == 0
                && input.weekdays.contains(&(weekday(*date) as u8 + 1))
        })
}

fn read(row: &Row<'_>) -> rusqlite::Result<Meeting> {
    let date = |index| -> rusqlite::Result<Date> {
        row.get::<_, String>(index)?.parse().map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                index,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })
    };
    let format = match row.get::<_, String>(6)?.as_str() {
        "in_person" => Format::InPerson,
        "remote" => Format::Remote,
        "hybrid" => Format::Hybrid,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    let mask = row.get::<_, u8>(8)?;
    Ok(Meeting {
        id: row.get(0)?,
        exceptions: Vec::new(),
        input: MeetingInput {
            start_date: date(1)?,
            end_date: date(2)?,
            start_time: row.get(3)?,
            end_time: row.get(4)?,
            time_zone: row.get(5)?,
            format,
            interval_weeks: row.get(7)?,
            weekdays: (1..=7).filter(|day| mask & (1 << (day - 1)) != 0).collect(),
        },
    })
}

pub fn list(db: &Connection, course: Uuid) -> Result<Vec<Meeting>, AppError> {
    let mut statement = db.prepare(&format!(
        "SELECT {COLUMNS} FROM course_meetings WHERE course_id=?1 ORDER BY start_date,start_time,id"
    )).map_err(storage_error)?;
    let mut meetings = statement
        .query_map([course.to_string()], read)
        .map_err(storage_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage_error)?;
    for meeting in &mut meetings {
        meeting.exceptions = exceptions(db, &meeting.id)?;
    }
    Ok(meetings)
}

pub fn save(
    db: &Connection,
    course: Uuid,
    id: Option<Uuid>,
    mut input: MeetingInput,
) -> Result<(), AppError> {
    validate(&mut input)?;
    persist(
        db,
        course,
        id.unwrap_or_else(Uuid::new_v4),
        id.is_some(),
        &input,
    )
}

fn validate_times(start: &str, end: &str) -> Result<(Time, Time), AppError> {
    let start = parse_time(start)
        .ok_or_else(|| validation("startTime", "Indique une heure de début valide."))?;
    let end =
        parse_time(end).ok_or_else(|| validation("endTime", "Indique une heure de fin valide."))?;
    if end <= start {
        return Err(validation(
            "endTime",
            "L’heure de fin doit suivre l’heure de début dans la même journée.",
        ));
    }
    Ok((start, end))
}

fn validate(input: &mut MeetingInput) -> Result<(), AppError> {
    validate_times(&input.start_time, &input.end_time)?;
    if input.interval_weeks == 0 {
        input.end_date = input.start_date;
        input.weekdays.clear();
    }
    if input.start_date.year() < 1 || input.end_date < input.start_date {
        return Err(validation(
            "endDate",
            "La date de fin doit être égale ou postérieure à la date de début.",
        ));
    }
    if input.weekdays.iter().any(|day| !(1..=7).contains(day))
        || (input.interval_weeks > 0 && input.weekdays.is_empty())
    {
        return Err(validation(
            "weekdays",
            "Choisis au moins un jour de la semaine.",
        ));
    }
    if occurrence_dates(input, None).next().is_none() {
        return Err(validation(
            "endDate",
            "Aucune séance ne correspond à ces jours dans la période choisie.",
        ));
    }
    TimeZone::get(&input.time_zone).map_err(|_| {
        validation(
            "timeZone",
            "Le fuseau horaire de cette séance est introuvable.",
        )
    })?;

    Ok(())
}

fn persist(
    db: &Connection,
    course: Uuid,
    id: Uuid,
    existing: bool,
    input: &MeetingInput,
) -> Result<(), AppError> {
    let mask = input
        .weekdays
        .iter()
        .fold(0, |mask, day| mask | (1 << (day - 1)));
    let sql = if existing {
        "UPDATE course_meetings SET start_date=?3,end_date=?4,start_time=?5,end_time=?6,
         time_zone=?7,format=?8,interval_weeks=?9,weekdays=?10 WHERE id=?1 AND course_id=?2"
    } else {
        "INSERT INTO course_meetings (id,course_id,start_date,end_date,start_time,end_time,time_zone,format,interval_weeks,weekdays)
         SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10 FROM courses WHERE id=?2"
    };
    let changed = db
        .execute(
            sql,
            params![
                id.to_string(),
                course.to_string(),
                input.start_date.to_string(),
                input.end_date.to_string(),
                input.start_time,
                input.end_time,
                input.time_zone,
                input.format.as_str(),
                input.interval_weeks,
                mask
            ],
        )
        .map_err(storage_error)?;
    if changed == 0 {
        return Err(AppError::WorkspaceMissing);
    }
    Ok(())
}

pub fn remove(db: &Connection, course: Uuid, id: Uuid) -> Result<(), AppError> {
    let changed = db
        .execute(
            "DELETE FROM course_meetings WHERE id=?1 AND course_id=?2",
            params![id.to_string(), course.to_string()],
        )
        .map_err(storage_error)?;
    if changed == 0 {
        return Err(AppError::WorkspaceMissing);
    }
    Ok(())
}

fn exceptions(db: &Connection, meeting: &str) -> Result<Vec<MeetingException>, AppError> {
    let mut statement = db
        .prepare(
            "SELECT original_date,moved_date,start_time,end_time FROM course_meeting_exceptions
         WHERE meeting_id=?1 ORDER BY original_date",
        )
        .map_err(storage_error)?;
    let mut rows = statement.query([meeting]).map_err(storage_error)?;
    let mut result = Vec::new();
    while let Some(row) = rows.next().map_err(storage_error)? {
        let original: String = row.get(0).map_err(storage_error)?;
        let moved: Option<String> = row.get(1).map_err(storage_error)?;
        result.push(MeetingException {
            original_date: original.parse().map_err(|_| AppError::Storage)?,
            moved: moved
                .map(|date| {
                    Ok::<_, AppError>(MeetingSlot {
                        date: date.parse().map_err(|_| AppError::Storage)?,
                        start_time: row.get(2).map_err(storage_error)?,
                        end_time: row.get(3).map_err(storage_error)?,
                    })
                })
                .transpose()?,
        });
    }
    Ok(result)
}

fn matches_date(input: &MeetingInput, date: Date) -> bool {
    occurrence_dates(
        input,
        Some(DateRange {
            start: date,
            end: date,
        }),
    )
    .next()
    .is_some()
}

fn write_exception(
    db: &Connection,
    meeting: Uuid,
    date: Date,
    slot: Option<&MeetingSlot>,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO course_meeting_exceptions(meeting_id,original_date,moved_date,start_time,end_time)
         VALUES(?1,?2,?3,?4,?5) ON CONFLICT(meeting_id,original_date) DO UPDATE SET
         moved_date=excluded.moved_date,start_time=excluded.start_time,end_time=excluded.end_time",
        params![meeting.to_string(), date.to_string(), slot.map(|slot| slot.date.to_string()),
            slot.map(|slot| &slot.start_time), slot.map(|slot| &slot.end_time)],
    ).map_err(storage_error)?;
    Ok(())
}

pub fn change_exception(
    db: &Connection,
    course: Uuid,
    id: Uuid,
    date: Date,
    change: ExceptionChange,
) -> Result<(), AppError> {
    let tx = db.unchecked_transaction().map_err(storage_error)?;
    let mut meeting = tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM course_meetings WHERE id=?1 AND course_id=?2"),
            params![id.to_string(), course.to_string()],
            read,
        )
        .optional()
        .map_err(storage_error)?
        .ok_or(AppError::WorkspaceMissing)?;

    let matching = matches_date(&meeting.input, date);
    let overrides = exceptions(&tx, &meeting.id)?;
    let has_override = overrides.iter().any(|item| item.original_date == date);
    if !matching && !has_override {
        return Err(validation(
            "date",
            "Cette date ne correspond à aucune séance de la série.",
        ));
    }
    match change {
        ExceptionChange::Cancel => write_exception(&tx, id, date, None)?,
        ExceptionChange::Move { slot } => {
            validate_times(&slot.start_time, &slot.end_time)?;
            if slot.date.year() < 1 {
                return Err(validation("date", "Indique une date de séance valide."));
            }
            write_exception(&tx, id, date, Some(&slot))?;
        }
        ExceptionChange::Restore => {
            tx.execute(
                "DELETE FROM course_meeting_exceptions WHERE meeting_id=?1 AND original_date=?2",
                params![meeting.id, date.to_string()],
            )
            .map_err(storage_error)?;
        }
        change @ (ExceptionChange::CancelFuture | ExceptionChange::MoveFuture { .. }) => {
            if !matching || meeting.input.interval_weeks == 0 {
                return Err(validation(
                    "date",
                    "Choisis une séance récurrente pour modifier les suivantes.",
                ));
            }
            if let ExceptionChange::MoveFuture { mut input } = change {
                validate(&mut input)?;
                let replacement = Uuid::new_v4();
                persist(&tx, course, replacement, false, &input)?;
                for item in overrides.iter().filter(|item| item.original_date > date) {
                    if item.moved.is_some() || matches_date(&input, item.original_date) {
                        write_exception(&tx, replacement, item.original_date, item.moved.as_ref())?;
                    }
                }
            }
            tx.execute(
                "DELETE FROM course_meeting_exceptions WHERE meeting_id=?1 AND original_date>=?2",
                params![meeting.id, date.to_string()],
            )
            .map_err(storage_error)?;
            let previous = date.checked_sub(1.day()).map_err(|_| AppError::Storage)?;
            meeting.input.end_date = previous;
            if occurrence_dates(&meeting.input, None).next().is_some() {
                persist(&tx, course, id, true, &meeting.input)?;
            } else {
                remove(&tx, course, id)?;
            }
        }
    }
    tx.commit().map_err(storage_error)
}

pub fn selection(db: &Connection) -> Result<Selection, AppError> {
    let (show_all, view, session_id, project_id) = db
        .query_row(
            "SELECT show_all_courses,view,session_id,project_id FROM calendar_settings WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .map_err(storage_error)?
        .unwrap_or_else(|| (true, CalendarView::Month.as_str().into(), None, None));
    let hidden = db
        .prepare("SELECT course_id FROM calendar_hidden_courses ORDER BY course_id")
        .map_err(storage_error)?
        .query_map([], |row| row.get(0))
        .map_err(storage_error)?
        .collect::<Result<_, _>>()
        .map_err(storage_error)?;
    Ok(Selection {
        show_all,
        hidden,
        view,
        session_id,
        project_id,
    })
}

fn set_mode(db: &Connection, show_all: bool) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO calendar_settings (id,show_all_courses) VALUES (1,?1)
         ON CONFLICT(id) DO UPDATE SET show_all_courses=excluded.show_all_courses",
        [show_all],
    )
    .map_err(storage_error)?;
    Ok(())
}

pub fn change_selection(db: &Connection, change: SelectionChange) -> Result<Selection, AppError> {
    let tx = db.unchecked_transaction().map_err(storage_error)?;
    match change {
        SelectionChange::Mode { show_all } => set_mode(&tx, show_all)?,
        SelectionChange::Course { course_id, visible } => {
            // Editing the displayed list while in "all" starts from the visible state.
            tx.execute(
                "DELETE FROM calendar_hidden_courses
                 WHERE coalesce((SELECT show_all_courses FROM calendar_settings WHERE id=1),1)",
                [],
            )
            .map_err(storage_error)?;
            let sql = if visible {
                "DELETE FROM calendar_hidden_courses WHERE course_id=?1"
            } else {
                "INSERT OR IGNORE INTO calendar_hidden_courses (course_id) SELECT id FROM courses WHERE id=?1"
            };
            tx.execute(sql, [course_id.to_string()])
                .map_err(storage_error)?;
            set_mode(&tx, false)?;
        }
        SelectionChange::View { view } => {
            tx.execute(
                "INSERT INTO calendar_settings (id,show_all_courses,view) VALUES (1,1,?1)
                 ON CONFLICT(id) DO UPDATE SET view=excluded.view",
                [view.as_str()],
            )
            .map_err(storage_error)?;
        }
        SelectionChange::Filters {
            session_id,
            project_id,
        } => {
            tx.execute(
                "INSERT INTO calendar_settings (id,show_all_courses,session_id,project_id)
                 VALUES (1,1,(SELECT id FROM sessions WHERE id=?1),
                    (SELECT id FROM active_projects WHERE id=?2 AND (?1 IS NULL OR session_id=?1)))
                 ON CONFLICT(id) DO UPDATE SET session_id=excluded.session_id,project_id=excluded.project_id",
                params![session_id.map(|id| id.to_string()), project_id.map(|id| id.to_string())],
            )
            .map_err(storage_error)?;
        }
    }
    let saved = selection(&tx)?;
    tx.commit().map_err(storage_error)?;
    Ok(saved)
}

pub fn occurrences(
    db: &Connection,
    session: Option<Uuid>,
    range: Option<DateRange>,
) -> Result<Vec<Occurrence>, AppError> {
    let mut statement = db.prepare(
        "SELECT m.id,m.start_date,m.end_date,m.start_time,m.end_time,m.time_zone,m.format,m.interval_weeks,m.weekdays,
                c.id,c.name
         FROM course_meetings m JOIN courses c ON c.id=m.course_id
         LEFT JOIN calendar_hidden_courses h ON h.course_id=c.id
         WHERE (?1 IS NULL OR c.session_id=?1)
           AND (h.course_id IS NULL OR coalesce((SELECT show_all_courses FROM calendar_settings WHERE id=1),1))
           AND ((?2 IS NULL OR m.end_date >= ?2) AND (?3 IS NULL OR m.start_date <= ?3)
             OR EXISTS (SELECT 1 FROM course_meeting_exceptions e WHERE e.meeting_id=m.id
               AND e.moved_date IS NOT NULL AND (?2 IS NULL OR e.moved_date >= ?2)
               AND (?3 IS NULL OR e.moved_date <= ?3)))
         ORDER BY m.start_date,m.start_time,m.id"
    ).map_err(storage_error)?;
    let mut rows = statement
        .query(params![
            session.map(|id| id.to_string()),
            range.map(|range| range.start.to_string()),
            range.map(|range| range.end.to_string())
        ])
        .map_err(storage_error)?;
    let mut result = Vec::new();
    while let Some(row) = rows.next().map_err(storage_error)? {
        let meeting = read(row).map_err(storage_error)?;
        let input = &meeting.input;
        let course_id: String = row.get(9).map_err(storage_error)?;
        let title: String = row.get(10).map_err(storage_error)?;
        let overrides = exceptions(db, &meeting.id)?;
        let zone = TimeZone::get(&input.time_zone).map_err(|_| AppError::Storage)?;
        let ordinary = occurrence_dates(input, range)
            .filter(|date| !overrides.iter().any(|item| item.original_date == *date))
            .map(|date| {
                (
                    date,
                    date,
                    input.start_time.as_str(),
                    input.end_time.as_str(),
                )
            });
        let moved = overrides.iter().filter_map(|item| {
            let slot = item.moved.as_ref()?;
            if range.is_some_and(|r| slot.date < r.start || slot.date > r.end) {
                return None;
            }
            Some((
                item.original_date,
                slot.date,
                slot.start_time.as_str(),
                slot.end_time.as_str(),
            ))
        });
        for (original_date, due, start, end) in ordinary.chain(moved) {
            let (start_time, end_time) = validate_times(start, end)?;
            let start = zone
                .to_ambiguous_timestamp(due.to_datetime(start_time))
                .compatible()
                .map_err(|_| AppError::Storage)?;
            let mut end = zone
                .to_ambiguous_timestamp(due.to_datetime(end_time))
                .compatible()
                .map_err(|_| AppError::Storage)?;
            // A clock change can move the start past an otherwise valid end time.
            if end <= start {
                end = start
                    .checked_add(start_time.duration_until(end_time))
                    .map_err(|_| AppError::Storage)?;
            }
            result.push(Occurrence {
                id: format!("{}-{original_date}", meeting.id),
                kind: "meeting",
                meeting_id: meeting.id.clone(),
                original_date,
                course_id: course_id.clone(),
                title: title.clone(),
                due,
                start_time: start.to_zoned(zone.clone()).strftime("%H:%M").to_string(),
                end_time: end.to_zoned(zone.clone()).strftime("%H:%M").to_string(),
                time_zone: input.time_zone.clone(),
                format: input.format,
                start,
                end,
            });
        }
    }
    Ok(result)
}
