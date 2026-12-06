use std::{fs, path::PathBuf};

use super::*;
use crate::{
    domain::{Accent, planning::Status},
    storage::{create_project, get_project, initialize, planning, update_project},
};

struct Device(PathBuf);

impl Device {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("synapse-sync-{}.sqlite3", Uuid::new_v4())))
    }

    fn open(&self) -> Connection {
        let mut connection = Connection::open(&self.0).unwrap();
        initialize(&mut connection).unwrap();
        connection
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn project_input(name: &str) -> ProjectInput {
    ProjectInput {
        name: name.into(),
        description: "Projet de session".into(),
        repository_url: Some("https://gitlab.com/synapse/session".into()),
        accent: Some(Accent::Jade),
    }
}

fn create(connection: &Connection) -> Uuid {
    create_project(connection, project_input("Session"))
        .unwrap()
        .id
        .parse()
        .unwrap()
}

fn publish(source: &Connection, recipient: &Connection, previous: Option<&str>, next: &str) {
    let uploads = uploads(source, 50).unwrap();
    let changes: Vec<_> = uploads
        .iter()
        .map(|upload| Download {
            record: upload.record.clone(),
            remote_version: upload.revision.clone(),
        })
        .collect();
    receive(recipient, previous, next, &changes).unwrap();
    for (upload, change) in uploads.iter().zip(changes) {
        assert!(acknowledge(source, upload, &change.remote_version).unwrap());
    }
}

#[test]
fn replicates_offline_edits_in_both_directions_and_after_reopening() {
    let mac = Device::new();
    let phone = Device::new();
    let mac_db = mac.open();
    let mut phone_db = phone.open();
    let project = create(&mac_db);
    let milestone = planning::save_milestone(
        &mac_db,
        project,
        None,
        MilestoneInput {
            title: "Remise".into(),
            status: Status::Todo,
            due_date: "2027-02-25".into(),
        },
    )
    .unwrap()
    .parse()
    .unwrap();
    let task = |title: &str, parent_id| TaskInput {
        title: title.into(),
        status: Status::Todo,
        parent_id,
        milestone_id: Some(milestone),
        start_date: Some("2027-02-10".into()),
        due_date: None,
    };
    let parent = planning::save_task(&mac_db, project, None, task("Rédiger", None))
        .unwrap()
        .parse()
        .unwrap();
    let child: Uuid = planning::save_task(&mac_db, project, None, task("Réviser", Some(parent)))
        .unwrap()
        .parse()
        .unwrap();

    let mut initial = uploads(&mac_db, 50).unwrap();
    let child_upload = initial.remove(
        initial
            .iter()
            .position(|entry| entry.record.id == child)
            .unwrap(),
    );
    let child_change = Download {
        record: child_upload.record.clone(),
        remote_version: child_upload.revision.clone(),
    };
    receive(&phone_db, None, "partiel", &[child_change]).unwrap();
    acknowledge(&mac_db, &child_upload, &child_upload.revision).unwrap();
    assert_eq!(
        pending_downloads(&phone_db).unwrap()[0].reason,
        PendingReason::Relations
    );
    drop(phone_db);
    phone_db = phone.open();
    assert_eq!(cursor(&phone_db).unwrap().as_deref(), Some("partiel"));
    publish(&mac_db, &phone_db, Some("partiel"), "complet");
    assert!(pending_downloads(&phone_db).unwrap().is_empty());
    assert!(uploads(&phone_db, 10).unwrap().is_empty());
    let saved = get_project(&phone_db, project).unwrap();
    assert_eq!(saved.accent, Some(Accent::Jade));
    assert_eq!(
        saved.repository_url,
        project_input("Session").repository_url
    );
    let plan = planning::get(&phone_db, project).unwrap();
    let saved_child = plan
        .tasks
        .iter()
        .find(|task| task.id == child.to_string())
        .unwrap();
    assert_eq!(
        saved_child.parent_id.as_deref(),
        Some(parent.to_string().as_str())
    );
    assert_eq!(saved_child.start_date.as_deref(), Some("2027-02-10"));
    assert_eq!(
        saved_child.effective_due_date.as_deref(),
        Some("2027-02-25")
    );

    planning::set_status(&phone_db, project, child, Status::Done, false).unwrap();
    drop(phone_db);
    phone_db = phone.open();
    publish(&phone_db, &mac_db, None, "statut");
    assert_eq!(
        planning::get(&mac_db, project).unwrap().milestones[0].completed_count,
        1
    );
    assert!(uploads(&mac_db, 10).unwrap().is_empty());
}

#[test]
fn preserves_deletions_and_waits_for_dependent_rows() {
    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let b = phone.open();
    let project = create(&a);
    let milestone: Uuid = planning::save_milestone(
        &a,
        project,
        None,
        MilestoneInput {
            title: "Remise".into(),
            status: Status::Todo,
            due_date: "2027-02-25".into(),
        },
    )
    .unwrap()
    .parse()
    .unwrap();
    let task = planning::save_task(
        &a,
        project,
        None,
        TaskInput {
            title: "Réviser".into(),
            status: Status::Todo,
            parent_id: None,
            milestone_id: Some(milestone),
            start_date: None,
            due_date: None,
        },
    )
    .unwrap();
    publish(&a, &b, None, "initial");
    a.execute("DELETE FROM tasks WHERE id = ?1", [&task])
        .unwrap();
    a.execute(
        "DELETE FROM milestones WHERE id = ?1",
        [milestone.to_string()],
    )
    .unwrap();
    let out = uploads(&a, 10).unwrap();
    assert_eq!(out.len(), 2);
    assert!(
        out.iter()
            .all(|upload| upload.record.payload.is_none() && upload.base_version.is_some())
    );
    publish(&a, &b, Some("initial"), "suppression");
    let plan = planning::get(&b, project).unwrap();
    assert!(plan.tasks.is_empty() && plan.milestones.is_empty());
    assert!(uploads(&b, 10).unwrap().is_empty());
    receive(&b, Some("initial"), "suppression", &[]).unwrap();
    assert!(receive(&b, None, "initial", &[]).is_err());
}

#[test]
fn keeps_both_concurrent_versions_and_rebases_only_the_acknowledged_write() {
    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let mut b = phone.open();
    let id = create(&a);
    publish(&a, &b, None, "initial");
    update_project(&a, id, project_input("Version Mac")).unwrap();
    let first = uploads(&a, 1).unwrap().remove(0);
    update_project(&a, id, project_input("Version Mac la plus récente")).unwrap();
    update_project(&b, id, project_input("Version iPhone")).unwrap();

    let change = Download {
        record: first.record.clone(),
        remote_version: "version-2".into(),
    };
    receive(&b, Some("initial"), "conflit", &[change]).unwrap();
    acknowledge(&a, &first, "version-2").unwrap();
    let remaining = uploads(&a, 10).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_ne!(remaining[0].revision, first.revision);
    assert_eq!(remaining[0].base_version.as_deref(), Some("version-2"));

    drop(b);
    b = phone.open();
    assert_eq!(get_project(&b, id).unwrap().name, "Version iPhone");
    let pending = pending_downloads(&b).unwrap();
    assert_eq!(pending[0].reason, PendingReason::LocalChange);
    assert_eq!(pending[0].change.record, first.record);
    assert!(uploads(&b, 10).unwrap().is_empty());
}

#[test]
fn migrates_existing_records_and_rolls_back_changes_with_their_journal() {
    let mut connection = Connection::open_in_memory().unwrap();
    for sql in &super::super::MIGRATIONS[..4] {
        connection.execute_batch(sql).unwrap();
    }
    connection.pragma_update(None, "user_version", 4).unwrap();
    let id = create(&connection);
    initialize(&mut connection).unwrap();
    let initial = uploads(&connection, 10).unwrap().remove(0);
    assert_eq!(initial.record.id, id);
    {
        let tx = transaction(&connection).unwrap();
        tx.execute(
            "UPDATE projects SET name = 'Annulé' WHERE id = ?1",
            [id.to_string()],
        )
        .unwrap();
        assert_ne!(uploads(&tx, 10).unwrap()[0].revision, initial.revision);
    }
    assert_eq!(
        uploads(&connection, 10).unwrap()[0].revision,
        initial.revision
    );

    let mut malformed = initial.record.clone();
    malformed.schema_version += 1;
    let recipient = Device::new();
    let db = recipient.open();
    assert!(
        receive(
            &db,
            None,
            "invalide",
            &[
                Download {
                    record: initial.record,
                    remote_version: "v1".into()
                },
                Download {
                    record: malformed,
                    remote_version: "v2".into()
                },
            ]
        )
        .is_err()
    );
    assert!(cursor(&db).unwrap().is_none());
    assert!(pending_downloads(&db).unwrap().is_empty());
    assert!(get_project(&db, id).is_err());
}

#[test]
fn project_deletion_preserves_documents_outside_the_sync_scope() {
    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let b = phone.open();
    let id = create(&a);
    publish(&a, &b, None, "initial");
    b.execute(
        "INSERT INTO documents (id, project_id, title, kind, markdown, state)
         VALUES (?1, ?2, 'Note locale', 'note', '', 'ready')",
        params![Uuid::new_v4().to_string(), id.to_string()],
    )
    .unwrap();
    assert!(uploads(&b, 10).unwrap().is_empty());
    a.execute("DELETE FROM projects WHERE id = ?1", [id.to_string()])
        .unwrap();
    publish(&a, &b, Some("initial"), "suppression");
    assert!(get_project(&b, id).is_ok());
    assert_eq!(
        pending_downloads(&b).unwrap()[0].reason,
        PendingReason::Relations
    );
    assert_eq!(
        b.query_row("SELECT count(*) FROM documents", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        1
    );
}

fn create_course(connection: &Connection) -> Uuid {
    grades::save_course(
        connection,
        None,
        CourseInput {
            name: "Analyse".into(),
            pass_threshold: Some(6000),
        },
    )
    .unwrap()
    .id
    .parse()
    .unwrap()
}

fn assessment(weight: u32, target: Option<crate::domain::grades::Target>) -> GradeInput {
    GradeInput {
        points: None,
        name: "Examen".into(),
        date: None,
        score: Some(8550),
        weight,
        target,
    }
}

#[test]
fn grade_waits_for_course_and_linked_items_across_restarts() {
    use crate::domain::grades::Target;

    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let b = phone.open();
    let project = create(&a);
    let course = create_course(&a);
    let milestone: Uuid = planning::save_milestone(
        &a,
        project,
        None,
        MilestoneInput {
            title: "Remise".into(),
            status: Status::Todo,
            due_date: "2027-02-25".into(),
        },
    )
    .unwrap()
    .parse()
    .unwrap();
    let task: Uuid = planning::save_task(
        &a,
        project,
        None,
        TaskInput {
            title: "Révision".into(),
            status: Status::Todo,
            parent_id: None,
            milestone_id: Some(milestone),
            start_date: None,
            due_date: None,
        },
    )
    .unwrap()
    .parse()
    .unwrap();
    for (name, target) in [
        ("Projet", Target::Project(project)),
        ("Jalon", Target::Milestone(milestone)),
        ("Tâche", Target::Task(task)),
    ] {
        grades::save_grade(
            &a,
            course,
            None,
            GradeInput {
                points: None,
                name: name.into(),
                date: Some("2027-02-25".into()),
                ..assessment(2000, Some(target))
            },
        )
        .unwrap();
    }

    let local = uploads(&a, 20).unwrap();
    let first: Vec<_> = local
        .iter()
        .filter(|upload| upload.record.kind == Kind::Grade)
        .map(|upload| Download {
            record: upload.record.clone(),
            remote_version: upload.revision.clone(),
        })
        .collect();
    receive(&b, None, "grades", &first).unwrap();
    assert_eq!(pending_downloads(&b).unwrap().len(), 3);
    assert!(grades::get(&b, course).is_err());

    let course_upload = local
        .iter()
        .find(|upload| upload.record.kind == Kind::Course)
        .unwrap();
    receive(
        &b,
        Some("grades"),
        "course",
        &[Download {
            record: course_upload.record.clone(),
            remote_version: course_upload.revision.clone(),
        }],
    )
    .unwrap();
    acknowledge(&a, course_upload, &course_upload.revision).unwrap();
    for pending in local
        .iter()
        .filter(|upload| upload.record.kind == Kind::Grade)
    {
        acknowledge(&a, pending, &pending.revision).unwrap();
    }
    assert!(grades::get(&b, course).unwrap().grades.is_empty());
    assert!(
        pending_downloads(&b)
            .unwrap()
            .iter()
            .all(|pending| pending.reason == PendingReason::Relations)
    );
    drop(b);

    let b = phone.open();
    publish(&a, &b, Some("course"), "complete");
    let detail = grades::get(&b, course).unwrap();
    let titles: Vec<_> = detail
        .grades
        .iter()
        .map(|grade| grade.link.as_ref().unwrap().title.as_str())
        .collect();
    assert_eq!(titles, ["Remise", "Session", "Révision"]);
    assert!(
        detail
            .grades
            .iter()
            .all(|grade| grade.date.as_deref() == Some("2027-02-25"))
    );
    assert_eq!(detail.course.course.pass_threshold, Some(6000));
    assert_eq!(detail.course.progress.earned, 51_300_000);
    assert!(pending_downloads(&b).unwrap().is_empty());
    assert!(uploads(&b, 20).unwrap().is_empty());

    // A target deletion on the source journals the explicit grade unlink.
    a.execute("DELETE FROM tasks WHERE id = ?1", [task.to_string()])
        .unwrap();
    let updates = uploads(&a, 20).unwrap();
    assert_eq!(updates.len(), 2);
    assert!(
        updates
            .iter()
            .any(|upload| upload.record.kind == Kind::Grade
                && upload.record.payload.as_ref().unwrap()["target"].is_null())
    );
    publish(&a, &b, Some("complete"), "unlinked");
    let detail = grades::get(&b, course).unwrap();
    assert_eq!(detail.grades.len(), 3);
    assert!(
        detail
            .grades
            .iter()
            .find(|grade| grade.name == "Tâche")
            .unwrap()
            .link
            .is_none()
    );
    assert!(planning::get(&b, project).unwrap().tasks.is_empty());
}

#[test]
fn divergent_grade_weights_are_held_until_they_fit() {
    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let b = phone.open();
    let course = create_course(&a);
    publish(&a, &b, None, "initial");
    grades::save_grade(&a, course, None, assessment(6000, None)).unwrap();
    grades::save_grade(&b, course, None, assessment(5000, None)).unwrap();
    publish(&a, &b, Some("initial"), "weights");
    let current = grades::get(&b, course).unwrap();
    assert_eq!(current.course.progress.assigned_weight, 5000);
    assert_eq!(
        pending_downloads(&b).unwrap()[0].reason,
        PendingReason::CourseWeight
    );

    let grade_id = current.grades[0].id.parse().unwrap();
    grades::save_grade(&b, course, Some(grade_id), assessment(4000, None)).unwrap();
    receive(&b, Some("weights"), "retry", &[]).unwrap();
    assert!(pending_downloads(&b).unwrap().is_empty());
    assert_eq!(
        grades::get(&b, course)
            .unwrap()
            .course
            .progress
            .assigned_weight,
        10000
    );
    publish(&b, &a, None, "return");
    assert_eq!(
        grades::get(&a, course)
            .unwrap()
            .course
            .progress
            .assigned_weight,
        10000
    );
}

#[test]
fn cascading_course_delete_respects_a_conflicting_grade_edit() {
    let mac = Device::new();
    let phone = Device::new();
    let a = mac.open();
    let b = phone.open();
    let course = create_course(&a);
    grades::save_grade(&a, course, None, assessment(6000, None)).unwrap();
    let clean = Device::new();
    let clean_db = clean.open();
    let initial: Vec<_> = uploads(&a, 20)
        .unwrap()
        .into_iter()
        .map(|upload| Download {
            remote_version: upload.revision,
            record: upload.record,
        })
        .collect();
    receive(&clean_db, None, "initial", &initial).unwrap();
    publish(&a, &b, None, "initial");
    let id = grades::get(&b, course).unwrap().grades[0]
        .id
        .parse()
        .unwrap();
    grades::save_grade(&b, course, Some(id), assessment(8000, None)).unwrap();
    grades::remove_course(&a, course).unwrap();
    let removals = uploads(&a, 20).unwrap();
    assert_eq!(removals.len(), 2);
    assert!(
        removals
            .iter()
            .all(|upload| upload.record.payload.is_none())
    );
    publish(&a, &b, Some("initial"), "removed");
    let pending = pending_downloads(&b).unwrap();
    assert!(
        pending
            .iter()
            .any(|item| item.change.record.kind == Kind::Course
                && item.reason == PendingReason::Relations)
    );
    assert!(
        pending
            .iter()
            .any(|item| item.change.record.kind == Kind::Grade
                && item.reason == PendingReason::LocalChange)
    );
    assert_eq!(grades::get(&b, course).unwrap().grades[0].weight, 8000);

    let changes: Vec<_> = removals
        .into_iter()
        .map(|upload| Download {
            remote_version: upload.revision,
            record: upload.record,
        })
        .collect();
    receive(&clean_db, Some("initial"), "tombstones", &changes).unwrap();
    assert!(grades::get(&clean_db, course).is_err());
    assert!(pending_downloads(&clean_db).unwrap().is_empty());
    assert!(uploads(&clean_db, 20).unwrap().is_empty());
}

#[test]
fn migration_backfills_courses_and_grades_without_touching_existing_registry_entries() {
    let mut old = Connection::open_in_memory().unwrap();
    for sql in &super::super::MIGRATIONS[..6] {
        old.execute_batch(sql).unwrap();
    }
    old.pragma_update(None, "user_version", 6).unwrap();
    let project = create(&old);
    let old_revision: String = old
        .query_row(
            "SELECT revision FROM sync_outbox WHERE id = ?1",
            [project.to_string()],
            |row| row.get(0),
        )
        .unwrap();
    let course = create_course(&old);
    old.execute(
        "INSERT INTO grades(id,course_id,name,score,weight) VALUES(?1,?2,'Examen',NULL,6000)",
        params![Uuid::new_v4().to_string(), course.to_string()],
    )
    .unwrap();
    initialize(&mut old).unwrap();
    let ready = uploads(&old, 20).unwrap();
    assert_eq!(ready.len(), 3);
    assert_eq!(
        ready
            .iter()
            .find(|upload| upload.record.id == project)
            .unwrap()
            .revision,
        old_revision
    );
    let receiver = Device::new();
    let receiver_db = receiver.open();
    publish(&old, &receiver_db, None, "migration");
    let detail = grades::get(&receiver_db, course).unwrap();
    assert_eq!(detail.grades[0].score, None);
    assert_eq!(detail.grades[0].weight, 6000);
}

#[test]
fn reconciles_an_ack_lost_to_network_and_preserves_a_newer_edit() {
    let phone = Device::new();
    let db = phone.open();
    let id = create(&db);
    let sent = uploads(&db, 1).unwrap().remove(0);
    update_project(&db, id, project_input("Nouvelle version hors ligne")).unwrap();
    receive_with_echoes(
        &db,
        None,
        "echo",
        &[],
        &[(sent.record, "v1".into(), sent.revision)],
    )
    .unwrap();
    let latest = uploads(&db, 1).unwrap().remove(0);
    assert_eq!(latest.base_version.as_deref(), Some("v1"));
    assert_eq!(
        latest.record.payload.unwrap()["name"],
        "Nouvelle version hors ligne"
    );
    assert!(pending_downloads(&db).unwrap().is_empty());
}

#[test]
fn conflict_choices_require_the_reviewed_remote_version() {
    let a = Device::new();
    let a = a.open();
    let b = Device::new();
    let b = b.open();
    let id = create(&a);
    publish(&a, &b, None, "initial");
    update_project(&a, id, project_input("Mac")).unwrap();
    update_project(&b, id, project_input("iPhone")).unwrap();
    publish(&a, &b, Some("initial"), "conflit");
    assert!(!resolve(&b, Kind::Project, id, "version périmée", false).unwrap());
    let pending = pending_downloads(&b).unwrap().remove(0).change;
    assert!(resolve(&b, Kind::Project, id, &pending.remote_version, false).unwrap());
    assert_eq!(get_project(&b, id).unwrap().name, "Mac");
    assert!(uploads(&b, 1).unwrap().is_empty());
}
