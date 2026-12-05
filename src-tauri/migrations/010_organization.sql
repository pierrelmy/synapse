ALTER TABLE projects ADD COLUMN trashed_at TEXT;
ALTER TABLE tasks ADD COLUMN trashed_at TEXT;
ALTER TABLE documents ADD COLUMN trashed_at TEXT;
ALTER TABLE grades ADD COLUMN points_earned INTEGER CHECK(points_earned BETWEEN 0 AND 1000000);
ALTER TABLE grades ADD COLUMN points_max INTEGER CHECK(
    (points_earned IS NULL AND points_max IS NULL) OR
    (points_earned IS NOT NULL AND points_max IS NOT NULL AND points_max BETWEEN 1 AND 1000000
     AND points_earned <= points_max AND score IS NOT NULL)
);

CREATE VIEW active_projects AS SELECT * FROM projects WHERE trashed_at IS NULL;
CREATE VIEW active_tasks AS
WITH RECURSIVE hidden(id) AS (
    SELECT id FROM tasks WHERE trashed_at IS NOT NULL
    UNION
    SELECT t.id FROM tasks t JOIN hidden h ON h.id = t.parent_id
)
SELECT t.* FROM tasks t JOIN active_projects p ON p.id=t.project_id
WHERE NOT EXISTS (SELECT 1 FROM hidden h WHERE h.id=t.id);
CREATE VIEW active_documents AS
SELECT d.* FROM documents d JOIN active_projects p ON p.id=d.project_id WHERE d.trashed_at IS NULL;

CREATE TABLE inbox_items (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
    kind TEXT NOT NULL CHECK(kind IN ('task','idea')),
    due TEXT CHECK(due IS NULL OR (length(due)=10 AND coalesce(date(due,'+0 days')=due,0))),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE task_dependencies (
    project_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    prerequisite_id TEXT NOT NULL CHECK(task_id <> prerequisite_id),
    PRIMARY KEY(task_id, prerequisite_id),
    FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE,
    FOREIGN KEY(project_id,prerequisite_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX prerequisites_reverse ON task_dependencies(prerequisite_id);

CREATE TABLE course_letters (
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 8),
    threshold INTEGER NOT NULL CHECK(threshold BETWEEN 0 AND 10000),
    PRIMARY KEY(course_id,label),
    UNIQUE(course_id,threshold)
) STRICT;

CREATE TABLE item_history (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('project','grade','document')),
    subject TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
) STRICT;
CREATE INDEX item_history_subject ON item_history(kind,subject,id);

CREATE TRIGGER project_history AFTER UPDATE OF description ON projects
WHEN OLD.description IS NOT NEW.description
AND (SELECT applying FROM sync_state WHERE id=1)=0
BEGIN
    INSERT INTO item_history(kind,subject,snapshot)
    VALUES('project', OLD.id, json_object('description', OLD.description));
END;

CREATE TRIGGER grade_history AFTER UPDATE OF name,score,weight,project_id,milestone_id,task_id,points_earned,points_max ON grades
WHEN (OLD.name IS NOT NEW.name OR OLD.score IS NOT NEW.score OR OLD.weight IS NOT NEW.weight
      OR OLD.project_id IS NOT NEW.project_id OR OLD.milestone_id IS NOT NEW.milestone_id OR OLD.task_id IS NOT NEW.task_id
      OR OLD.points_earned IS NOT NEW.points_earned OR OLD.points_max IS NOT NEW.points_max)
AND (SELECT applying FROM sync_state WHERE id=1)=0
BEGIN
    INSERT INTO item_history(kind,subject,snapshot) VALUES('grade', OLD.id,
        json_object('name',OLD.name,'score',OLD.score,'weight',OLD.weight,
            'points',json(CASE WHEN OLD.points_max IS NOT NULL THEN json_object('earned',OLD.points_earned,'max',OLD.points_max) END),
            'target',json(CASE
              WHEN OLD.project_id IS NOT NULL THEN json_object('kind','project','id',OLD.project_id)
              WHEN OLD.milestone_id IS NOT NULL THEN json_object('kind','milestone','id',OLD.milestone_id)
              WHEN OLD.task_id IS NOT NULL THEN json_object('kind','task','id',OLD.task_id)
            END)));
END;

CREATE TRIGGER document_history BEFORE UPDATE OF title,markdown ON documents
WHEN OLD.kind='note' AND (SELECT applying FROM sync_state WHERE id=1)=0
BEGIN
    INSERT INTO item_history(kind,subject,snapshot) VALUES('document', OLD.id,
        json_object('title',OLD.title,'markdown',OLD.markdown,'tags',json(coalesce((
            SELECT json_group_array(t.label) FROM document_tags dt JOIN tags t
              ON (t.project_id,t.key)=(dt.project_id,dt.tag_key) WHERE dt.document_id=OLD.id
        ),'[]'))));
END;
