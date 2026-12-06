use rusqlite::{Connection, params};
use serde::Serialize;
use uuid::Uuid;

use super::{assessments, grades, meetings, organizer, storage_error};
use crate::domain::AppError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    id: String,
    kind: String,
    project_id: String,
    project: String,
    title: String,
    due: String,
    session_id: Option<String>,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Event {
    Deadline(Deadline),
    Meeting(meetings::Occurrence),
    Assessment(assessments::Event),
}

pub fn calendar(
    db: &Connection,
    project: Option<Uuid>,
    session: Option<Uuid>,
    range: Option<meetings::DateRange>,
) -> Result<Vec<Event>, AppError> {
    if range.is_some_and(|range| range.end < range.start) {
        return Err(AppError::WorkspaceMissing);
    }
    let mut statement = db.prepare(
        "WITH events(id,kind,project_id,project,title,due,session_id) AS (
           SELECT t.id,'task',p.id,p.name,t.title,coalesce(t.due_date,m.due_date),p.session_id
           FROM active_tasks t JOIN active_projects p ON p.id=t.project_id LEFT JOIN milestones m ON m.id=t.milestone_id
           UNION ALL
           SELECT m.id,'milestone',p.id,p.name,m.title,m.due_date,p.session_id
           FROM milestones m JOIN active_projects p ON p.id=m.project_id
        ) SELECT * FROM events WHERE due IS NOT NULL AND (?1 IS NULL OR project_id=?1)
          AND (?2 IS NULL OR session_id=?2) AND (?3 IS NULL OR due>=?3) AND (?4 IS NULL OR due<=?4)
          ORDER BY due,title,id"
    ).map_err(storage_error)?;
    let mut events = statement
        .query_map(
            params![
                project.map(|id| id.to_string()),
                session.map(|id| id.to_string()),
                range.map(|range| range.start.to_string()),
                range.map(|range| range.end.to_string()),
            ],
            |r| {
                Ok(Event::Deadline(Deadline {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    project_id: r.get(2)?,
                    project: r.get(3)?,
                    title: r.get(4)?,
                    due: r.get(5)?,
                    session_id: r.get(6)?,
                }))
            },
        )
        .map_err(storage_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage_error)?;
    events.extend(
        meetings::occurrences(db, session, range)?
            .into_iter()
            .map(Event::Meeting),
    );
    events.extend(
        assessments::calendar(db, session, range)?
            .into_iter()
            .map(Event::Assessment),
    );
    Ok(events)
}

fn ics_text(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "\\n")
        .replace(';', "\\;")
        .replace(',', "\\,")
}

fn ics_line(out: &mut String, line: &str) {
    let mut bytes = 0;
    for ch in line.chars() {
        if bytes + ch.len_utf8() > 75 {
            out.push_str("\r\n ");
            bytes = 1;
        }
        out.push(ch);
        bytes += ch.len_utf8();
    }
    out.push_str("\r\n");
}

pub fn ics(
    db: &Connection,
    project: Option<Uuid>,
    session: Option<Uuid>,
) -> Result<String, AppError> {
    let stamp: String = db
        .query_row("SELECT strftime('%Y%m%dT%H%M%SZ','now')", [], |r| r.get(0))
        .map_err(storage_error)?;
    let mut text = String::from(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Synapse//Calendrier//FR\r\nCALSCALE:GREGORIAN\r\n",
    );
    for event in calendar(db, project, session, None)? {
        text.push_str("BEGIN:VEVENT\r\n");
        ics_line(&mut text, &format!("DTSTAMP:{stamp}"));
        match event {
            Event::Deadline(event) => {
                ics_line(
                    &mut text,
                    &format!("UID:{}-{}@nexus.local", event.kind, event.id),
                );
                ics_line(
                    &mut text,
                    &format!("DTSTART;VALUE=DATE:{}", event.due.replace('-', "")),
                );
                ics_line(&mut text, &format!("SUMMARY:{}", ics_text(&event.title)));
                ics_line(
                    &mut text,
                    &format!("DESCRIPTION:{}", ics_text(&event.project)),
                );
            }
            Event::Assessment(event) => {
                ics_line(
                    &mut text,
                    &format!("UID:assessment-{}@nexus.local", event.id),
                );
                match event.start {
                    Some(start) => ics_line(
                        &mut text,
                        &format!("DTSTART:{}", start.strftime("%Y%m%dT%H%M%SZ")),
                    ),
                    None => ics_line(
                        &mut text,
                        &format!("DTSTART;VALUE=DATE:{}", event.due.strftime("%Y%m%d")),
                    ),
                }
                ics_line(&mut text, &format!("SUMMARY:{}", ics_text(&event.title)));
                ics_line(
                    &mut text,
                    &format!(
                        "DESCRIPTION:{}",
                        ics_text(&format!(
                            "{} · {}",
                            event.assessment_kind.label(),
                            event.course
                        ))
                    ),
                );
            }
            Event::Meeting(event) => {
                ics_line(&mut text, &format!("UID:meeting-{}@nexus.local", event.id));
                ics_line(
                    &mut text,
                    &format!("DTSTART:{}", event.start.strftime("%Y%m%dT%H%M%SZ")),
                );
                ics_line(
                    &mut text,
                    &format!("DTEND:{}", event.end.strftime("%Y%m%dT%H%M%SZ")),
                );
                ics_line(&mut text, &format!("SUMMARY:{}", ics_text(&event.title)));
                ics_line(&mut text, &format!("DESCRIPTION:{}", event.format.label()));
            }
        }
        text.push_str("END:VEVENT\r\n");
    }
    text.push_str("END:VCALENDAR\r\n");
    Ok(text)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseReport {
    id: String,
    name: String,
    weighted: u32,
    assessed: u32,
    assigned: u32,
    threshold: Option<u32>,
    letter: Option<String>,
    result: String,
}

pub fn session_report(db: &Connection, session: Uuid) -> Result<Vec<CourseReport>, AppError> {
    let mut statement = db
        .prepare("SELECT id FROM courses WHERE session_id=?1 ORDER BY name COLLATE NOCASE,id")
        .map_err(storage_error)?;
    let ids = statement
        .query_map([session.to_string()], |r| r.get::<_, String>(0))
        .map_err(storage_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage_error)?;
    ids.into_iter()
        .map(|id| {
            let uuid = id.parse().map_err(|_| AppError::Storage)?;
            let detail = grades::get(db, uuid)?;
            let progress = detail.course.progress;
            let threshold = detail.course.course.pass_threshold;
            let complete = progress.scored_weight == 10_000;
            let letter = if complete {
                organizer::letters(db, uuid)?
                    .into_iter()
                    .find(|letter| progress.earned >= letter.threshold * 10_000)
                    .map(|letter| letter.label)
            } else {
                None
            };
            let result = match (complete, threshold) {
                (false, _) => "Provisoire",
                (true, Some(goal)) if progress.earned >= goal * 10_000 => "Réussi",
                (true, Some(_)) => "Seuil non atteint",
                _ => "Complet",
            }
            .to_string();
            Ok(CourseReport {
                id,
                name: detail.course.course.name,
                weighted: progress.earned,
                assessed: progress.scored_weight,
                assigned: progress.assigned_weight,
                threshold,
                letter,
                result,
            })
        })
        .collect()
}

fn csv_cell(value: &str) -> String {
    let escape = value.trim_start().starts_with(['=', '+', '-', '@'])
        || value.starts_with(['\t', '\r', '\n']);
    format!(
        "\"{}{}\"",
        if escape { "'" } else { "" },
        value.replace('"', "\"\"")
    )
}

pub fn csv(db: &Connection, session: Uuid) -> Result<String, AppError> {
    let mut output = String::from(
        "\u{feff}Cours,Total pondéré sur 100,Pondération notée (%),Pondération attribuée (%),Seuil (%),Lettre,Résultat\r\n",
    );
    for item in session_report(db, session)? {
        output.push_str(&format!(
            "{},{},{},{},{},{},{}\r\n",
            csv_cell(&item.name),
            f64::from(item.weighted) / 1_000_000.0,
            f64::from(item.assessed) / 100.0,
            f64::from(item.assigned) / 100.0,
            item.threshold
                .map(|x| (f64::from(x) / 100.0).to_string())
                .unwrap_or_default(),
            csv_cell(item.letter.as_deref().unwrap_or_default()),
            csv_cell(&item.result)
        ));
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{
            ProjectInput,
            grades::{CourseInput, GradeInput},
            planning::{Status, TaskInput},
        },
        storage::{
            create_project, initialize, planning,
            workspace::{self, MemberKind},
        },
    };

    #[test]
    fn scheduled_assessment_uses_the_same_grade_and_stops_reminding_when_scored() {
        use crate::domain::grades::{Assessment, AssessmentChange, AssessmentKind};
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let course: Uuid = grades::save_course(
            &db,
            None,
            CourseInput {
                name: "Physique".into(),
                pass_threshold: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        let assessment = || AssessmentChange::Set {
            assessment: Assessment {
                kind: AssessmentKind::Exam,
                start_time: Some("09:00".into()),
                time_zone: "America/Toronto".into(),
                reminder_hours: Some(24),
            },
        };
        let input = |date: Option<&str>, score| GradeInput {
            name: "Intra".into(),
            date: date.map(str::to_owned),
            weight: 4000,
            score,
            target: None,
            points: None,
        };
        assert!(
            grades::save_grade_with_assessment(
                &db,
                course,
                None,
                input(None, None),
                Some(assessment())
            )
            .is_err()
        );
        assert!(grades::get(&db, course).unwrap().grades.is_empty());
        grades::save_grade_with_assessment(
            &db,
            course,
            None,
            input(Some("2027-03-21"), None),
            Some(assessment()),
        )
        .unwrap();
        let grade = grades::get(&db, course).unwrap().grades.remove(0);
        assert_eq!(
            grade.assessment.unwrap().start_time.as_deref(),
            Some("09:00")
        );
        let id: Uuid = grade.id.parse().unwrap();
        let hit = workspace::search(&db, "physique examen").unwrap().remove(0);
        assert_eq!(hit.path, format!("/notes/{course}?evaluation={id}"));
        assert_eq!(hit.title, "Intra");
        let reminder = assessments::reminders(&db).unwrap().remove(0);
        assert_eq!(reminder["id"], format!("assessment-{id}"));
        assert_eq!(
            reminder["timestamp"],
            "2027-03-20T13:00:00Z"
                .parse::<jiff::Timestamp>()
                .unwrap()
                .as_second()
        );
        let archive = ics(&db, None, None).unwrap();
        assert!(archive.contains("DTSTART:20270321T130000Z"));
        assert!(archive.contains(&format!("UID:assessment-{id}@nexus.local")));

        grades::save_grade_with_assessment(
            &db,
            course,
            Some(id),
            input(Some("2027-03-21"), Some(8500)),
            Some(assessment()),
        )
        .unwrap();
        let detail = grades::get(&db, course).unwrap();
        assert_eq!(detail.grades.len(), 1);
        assert_eq!(detail.grades[0].score, Some(8500));
        assert_eq!(detail.course.progress.scored_weight, 4000);
        assert!(assessments::reminders(&db).unwrap().is_empty());

        meetings::change_selection(
            &db,
            meetings::SelectionChange::Course {
                course_id: course,
                visible: false,
            },
        )
        .unwrap();
        assert!(calendar(&db, None, None, None).unwrap().is_empty());
        assert!(!ics(&db, None, None).unwrap().contains("VEVENT"));

        grades::save_grade_with_assessment(
            &db,
            course,
            Some(id),
            input(Some("2027-03-21"), Some(8500)),
            Some(AssessmentChange::Remove),
        )
        .unwrap();
        let hit = workspace::search(&db, "physique intra").unwrap().remove(0);
        assert_eq!(hit.path, format!("/notes/{course}?evaluation={id}"));
        assert_eq!(hit.kind, "Évaluation");
        let saved = grades::get(&db, course).unwrap().grades.remove(0);
        assert!(saved.assessment.is_none());
        assert_eq!(saved.score, Some(8500));
    }

    #[test]
    fn recurring_exceptions_preserve_earlier_dates_and_export_moved_occurrences() {
        use crate::storage::meetings::{ExceptionChange, MeetingSlot};
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let course: Uuid = grades::save_course(
            &db,
            None,
            CourseInput {
                name: "Analyse".into(),
                pass_threshold: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        let series = |start, end, week, time| {
            serde_json::from_value(serde_json::json!({
                "startDate": start, "endDate": end, "startTime": time, "endTime": "13:00",
                "timeZone": "America/Toronto", "intervalWeeks": 1, "weekdays": [week],
            }))
            .unwrap()
        };
        meetings::save(
            &db,
            course,
            None,
            series("2027-03-01", "2027-03-29", 1, "09:00"),
        )
        .unwrap();
        let saved = serde_json::to_value(meetings::list(&db, course).unwrap()).unwrap();
        let id: Uuid = saved[0]["id"].as_str().unwrap().parse().unwrap();
        let day = |value: &str| value.parse().unwrap();
        assert!(
            meetings::change_exception(&db, course, id, day("2027-03-02"), ExceptionChange::Cancel)
                .is_err()
        );
        meetings::change_exception(&db, course, id, day("2027-03-08"), ExceptionChange::Cancel)
            .unwrap();
        meetings::change_exception(
            &db,
            course,
            id,
            day("2027-03-15"),
            ExceptionChange::Move {
                slot: MeetingSlot {
                    date: day("2027-04-02"),
                    start_time: "10:00".into(),
                    end_time: "11:00".into(),
                },
            },
        )
        .unwrap();
        let saved = serde_json::to_value(meetings::list(&db, course).unwrap()).unwrap();
        assert_eq!(
            saved[0]["exceptions"][0],
            serde_json::json!({"originalDate": "2027-03-08"})
        );
        let range = meetings::DateRange {
            start: day("2027-04-01"),
            end: day("2027-04-04"),
        };
        let moved = serde_json::to_value(calendar(&db, None, None, Some(range)).unwrap()).unwrap();
        assert_eq!(moved[0]["due"], "2027-04-02");
        assert_eq!(moved[0]["originalDate"], "2027-03-15");
        assert_eq!(moved[0]["id"], format!("{id}-2027-03-15"));

        meetings::change_exception(
            &db,
            course,
            id,
            day("2027-03-22"),
            ExceptionChange::MoveFuture {
                input: series("2027-03-24", "2027-03-31", 3, "11:00"),
            },
        )
        .unwrap();
        let archive = ics(&db, None, None).unwrap();
        assert!(archive.contains("DTSTART:20270301T140000Z"));
        assert!(!archive.contains("DTSTART:20270308"));
        assert!(!archive.contains("DTSTART:20270322"));
        assert!(archive.contains("DTSTART:20270324T150000Z"));
        assert!(archive.contains("DTSTART:20270402T140000Z"));
        meetings::change_exception(&db, course, id, day("2027-03-08"), ExceptionChange::Restore)
            .unwrap();
        assert!(
            ics(&db, None, None)
                .unwrap()
                .contains("DTSTART:20270308T140000Z")
        );
        let saved = serde_json::to_value(meetings::list(&db, course).unwrap()).unwrap();
        let replacement = saved[1]["id"].as_str().unwrap().parse().unwrap();
        meetings::change_exception(
            &db,
            course,
            replacement,
            day("2027-03-31"),
            ExceptionChange::CancelFuture,
        )
        .unwrap();
        assert!(!ics(&db, None, None).unwrap().contains("DTSTART:20270331"));
    }

    #[test]
    fn calendar_and_export_share_recurring_meetings_and_course_filters() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let course: Uuid = grades::save_course(
            &db,
            None,
            CourseInput {
                name: "Analyse".into(),
                pass_threshold: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        workspace::save_session(&db, None, "Hiver".into(), false).unwrap();
        let session: Uuid = workspace::sessions(&db).unwrap().sessions[0]
            .id
            .parse()
            .unwrap();
        workspace::assign(&db, MemberKind::Course, course, Some(session)).unwrap();

        let input = serde_json::from_value(serde_json::json!({
            "startDate": "2027-03-07",
            "endDate": "2027-03-21",
            "startTime": "09:00",
            "endTime": "10:15",
            "timeZone": "America/Toronto",
            "format": "hybrid",
            "intervalWeeks": 2,
            "weekdays": [1, 7]
        }))
        .unwrap();
        meetings::save(&db, course, None, input).unwrap();
        let range = meetings::DateRange {
            start: "2027-03-08".parse().unwrap(),
            end: "2027-03-21".parse().unwrap(),
        };
        let events = calendar(&db, Some(Uuid::new_v4()), Some(session), Some(range)).unwrap();
        let events = serde_json::to_value(events).unwrap();
        assert_eq!(events.as_array().unwrap().len(), 2);
        assert_eq!(events[0]["due"], "2027-03-15");
        assert_eq!(events[1]["due"], "2027-03-21");
        assert_eq!(events[1]["startTime"], "09:00");
        assert_eq!(events[1]["start"], "2027-03-21T13:00:00Z");
        assert_eq!(events[1]["courseId"], course.to_string());
        assert_eq!(events[1]["kind"], "meeting");

        let archive = ics(&db, None, Some(session)).unwrap();
        assert!(archive.contains("DTSTART:20270307T140000Z"));
        assert!(archive.contains("DTSTART:20270315T130000Z"));
        assert!(archive.contains("DTSTART:20270321T130000Z"));
        assert!(archive.contains("DTEND:20270321T141500Z"));
        assert!(archive.contains(&format!(
            "UID:meeting-{}@nexus.local",
            events[1]["id"].as_str().unwrap()
        )));
        assert!(
            !ics(&db, None, Some(Uuid::new_v4()))
                .unwrap()
                .contains("VEVENT")
        );

        let change = serde_json::from_value(serde_json::json!({
            "kind": "course",
            "courseId": course.to_string(),
            "visible": false,
        }))
        .unwrap();
        meetings::change_selection(&db, change).unwrap();
        assert!(
            calendar(&db, None, Some(session), Some(range))
                .unwrap()
                .is_empty()
        );
        assert!(!ics(&db, None, Some(session)).unwrap().contains("VEVENT"));
        meetings::change_selection(&db, meetings::SelectionChange::Mode { show_all: true })
            .unwrap();
        assert_eq!(
            calendar(&db, None, Some(session), Some(range))
                .unwrap()
                .len(),
            2
        );
        meetings::change_selection(&db, meetings::SelectionChange::Mode { show_all: false })
            .unwrap();
        assert!(
            calendar(&db, None, Some(session), Some(range))
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn exports_scoped_calendar_and_session_results() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        let project: Uuid = create_project(
            &db,
            ProjectInput {
                name: "Projet, été".into(),
                description: String::new(),
                repository_url: None,
                accent: None,
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        workspace::save_session(&db, None, "Hiver".into(), true).unwrap();
        let session: Uuid = workspace::sessions(&db).unwrap().sessions[0]
            .id
            .parse()
            .unwrap();
        workspace::assign(&db, MemberKind::Project, project, Some(session)).unwrap();
        planning::save_task(
            &db,
            project,
            None,
            TaskInput {
                title: "Échéance; ".to_string() + &"é".repeat(80),
                status: Status::Done,
                parent_id: None,
                milestone_id: None,
                start_date: None,
                due_date: Some("2027-02-10".into()),
            },
        )
        .unwrap();
        let archive = ics(&db, None, Some(session)).unwrap();
        assert!(archive.contains("DTSTART;VALUE=DATE:20270210"));
        assert!(archive.contains("DESCRIPTION:Projet\\, été"));
        assert!(archive.contains("SUMMARY:Échéance\\;"));
        assert!(archive.split("\r\n").all(|line| line.len() <= 75));
        assert!(
            !ics(&db, Some(Uuid::new_v4()), None)
                .unwrap()
                .contains("VEVENT")
        );

        let course: Uuid = grades::save_course(
            &db,
            None,
            CourseInput {
                name: "=Cours".into(),
                pass_threshold: Some(6000),
            },
        )
        .unwrap()
        .id
        .parse()
        .unwrap();
        workspace::assign(&db, MemberKind::Course, course, Some(session)).unwrap();
        grades::save_grade(
            &db,
            course,
            None,
            GradeInput {
                name: "Final".into(),
                date: None,
                score: Some(8500),
                points: None,
                weight: 10_000,
                target: None,
            },
        )
        .unwrap();
        organizer::save_letters(
            &db,
            course,
            vec![organizer::Letter {
                label: "B".into(),
                threshold: 8000,
            }],
        )
        .unwrap();
        let report = csv(&db, session).unwrap();
        assert!(report.contains("\"'=Cours\",85,100,100,60,\"B\",\"Réussi\""));
    }
}
