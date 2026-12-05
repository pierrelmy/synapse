ALTER TABLE grades ADD COLUMN date TEXT CHECK (
    date IS NULL OR (length(date) = 10 AND substr(date, 1, 4) BETWEEN '0001' AND '9999'
                     AND coalesce(date(date, '+0 days') = date, 0))
);

DROP TRIGGER grade_history;
DELETE FROM item_history WHERE kind = 'grade';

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
    'course_id', course_id, 'name', name, 'score', score, 'weight', weight, 'date', date,
    'target', json(CASE
        WHEN project_id IS NOT NULL THEN json_object('kind', 'project', 'id', project_id)
        WHEN milestone_id IS NOT NULL THEN json_object('kind', 'milestone', 'id', milestone_id)
        WHEN task_id IS NOT NULL THEN json_object('kind', 'task', 'id', task_id)
    END)
) FROM grades;
