ALTER TABLE sync_inbox ADD COLUMN weight_blocked INTEGER NOT NULL DEFAULT 0
    CHECK (weight_blocked IN (0, 1));

DROP VIEW sync_registry;
CREATE VIEW sync_registry AS
SELECT 'project' AS kind, id, json_object(
    'name', name, 'description', description, 'repositoryUrl', repository_url,
    'accent', accent, 'created_at', created_at, 'updated_at', updated_at
) AS payload FROM projects
UNION ALL
SELECT 'milestone', id, json_object(
    'project_id', project_id, 'title', title, 'status', status, 'dueDate', due_date
) FROM milestones
UNION ALL
SELECT 'task', id, json_object(
    'project_id', project_id, 'title', title, 'status', status, 'parentId', parent_id,
    'milestoneId', milestone_id, 'dueDate', due_date, 'startDate', start_date
) FROM tasks
UNION ALL
SELECT 'course', id, json_object(
    'name', name, 'passThreshold', pass_threshold
) FROM courses
UNION ALL
SELECT 'grade', id, json_object(
    'course_id', course_id, 'name', name, 'score', score, 'weight', weight,
    'target', json(CASE
        WHEN project_id IS NOT NULL THEN json_object('kind', 'project', 'id', project_id)
        WHEN milestone_id IS NOT NULL THEN json_object('kind', 'milestone', 'id', milestone_id)
        WHEN task_id IS NOT NULL THEN json_object('kind', 'task', 'id', task_id)
    END)
) FROM grades;

INSERT INTO sync_outbox (kind, id, revision)
SELECT kind, id, lower(hex(randomblob(16))) FROM sync_registry WHERE kind IN ('course', 'grade');

CREATE TRIGGER sync_courses_insert AFTER INSERT ON courses
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('course', NEW.id);
END;

CREATE TRIGGER sync_courses_update AFTER UPDATE ON courses
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('course', NEW.id);
END;

CREATE TRIGGER sync_courses_delete AFTER DELETE ON courses
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('course', OLD.id);
END;

CREATE TRIGGER sync_grades_insert AFTER INSERT ON grades
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('grade', NEW.id);
END;

CREATE TRIGGER sync_grades_update AFTER UPDATE ON grades
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('grade', NEW.id);
END;

CREATE TRIGGER sync_grades_delete AFTER DELETE ON grades
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('grade', OLD.id);
END;
