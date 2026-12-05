CREATE TABLE milestones (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
    due_date TEXT NOT NULL CHECK (length(due_date) = 10 AND coalesce(date(due_date, '+0 days') = due_date, 0)),
    status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'done')),
    UNIQUE (project_id, id)
) STRICT;

CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
    status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'done')),
    parent_id TEXT CHECK (parent_id <> id),
    milestone_id TEXT,
    due_date TEXT CHECK (due_date IS NULL OR
        (length(due_date) = 10 AND coalesce(date(due_date, '+0 days') = due_date, 0))),
    UNIQUE (project_id, id),
    FOREIGN KEY (project_id, parent_id) REFERENCES tasks(project_id, id),
    FOREIGN KEY (project_id, milestone_id) REFERENCES milestones(project_id, id)
) STRICT;

CREATE INDEX tasks_parent ON tasks(project_id, parent_id);
CREATE INDEX tasks_milestone ON tasks(project_id, milestone_id);
