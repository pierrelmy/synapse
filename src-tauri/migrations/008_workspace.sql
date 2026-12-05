CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;
ALTER TABLE projects ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
ALTER TABLE courses ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;

CREATE TABLE reminders (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
    milestone_id TEXT UNIQUE REFERENCES milestones(id) ON DELETE CASCADE,
    days_before INTEGER NOT NULL CHECK (days_before BETWEEN 0 AND 30),
    CHECK ((task_id IS NOT NULL) <> (milestone_id IS NOT NULL))
) STRICT;

DROP TRIGGER sync_projects_update;
CREATE TRIGGER sync_projects_update
AFTER UPDATE OF name, description, repository_url, created_at, updated_at, accent ON projects
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('project', NEW.id);
END;

DROP TRIGGER sync_courses_update;
CREATE TRIGGER sync_courses_update
AFTER UPDATE OF name, pass_threshold ON courses
BEGIN
    INSERT INTO sync_dirty (kind, id) VALUES ('course', NEW.id);
END;
