-- A dirty row points at the current registry row. A missing registry row is a deletion.
CREATE TABLE sync_outbox (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    revision TEXT NOT NULL,
    PRIMARY KEY (kind, id)
) STRICT;

CREATE TABLE sync_versions (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    remote_version TEXT NOT NULL,
    PRIMARY KEY (kind, id)
) STRICT;

CREATE TABLE sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    cursor TEXT,
    applying INTEGER NOT NULL DEFAULT 0 CHECK (applying IN (0, 1))
) STRICT;
INSERT INTO sync_state (id) VALUES (1);

CREATE TABLE sync_inbox (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    remote_version TEXT NOT NULL,
    payload TEXT CHECK (json_valid(payload)),
    PRIMARY KEY (kind, id)
) STRICT;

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
) FROM tasks;

INSERT INTO sync_outbox (kind, id, revision)
SELECT kind, id, lower(hex(randomblob(16))) FROM sync_registry;

CREATE VIEW sync_dirty AS SELECT kind, id FROM sync_outbox;

CREATE TRIGGER sync_mark_dirty INSTEAD OF INSERT ON sync_dirty
WHEN (SELECT applying FROM sync_state WHERE id = 1) = 0
BEGIN
    INSERT INTO sync_outbox (kind, id, revision)
    VALUES (NEW.kind, NEW.id, lower(hex(randomblob(16))))
    ON CONFLICT (kind, id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER sync_projects_insert AFTER INSERT ON projects
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('project', NEW.id);
END;

CREATE TRIGGER sync_projects_update AFTER UPDATE ON projects
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('project', NEW.id);
END;

CREATE TRIGGER sync_projects_delete AFTER DELETE ON projects
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('project', OLD.id);
END;

CREATE TRIGGER sync_milestones_insert AFTER INSERT ON milestones
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('milestone', NEW.id);
END;

CREATE TRIGGER sync_milestones_update AFTER UPDATE ON milestones
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('milestone', NEW.id);
END;

CREATE TRIGGER sync_milestones_delete AFTER DELETE ON milestones
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('milestone', OLD.id);
END;

CREATE TRIGGER sync_tasks_insert AFTER INSERT ON tasks
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('task', NEW.id);
END;

CREATE TRIGGER sync_tasks_update AFTER UPDATE ON tasks
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('task', NEW.id);
END;

CREATE TRIGGER sync_tasks_delete AFTER DELETE ON tasks
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('task', OLD.id);
END;
