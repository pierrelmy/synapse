ALTER TABLE projects ADD COLUMN accent TEXT CHECK (accent IN ('iris', 'blue', 'jade', 'copper'));

CREATE TABLE documents (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
    kind TEXT NOT NULL CHECK (kind IN ('note', 'attachment')),
    markdown TEXT,
    original_name TEXT,
    extension TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'ready')),
    UNIQUE (project_id, id),
    CHECK (
        (kind = 'note' AND markdown IS NOT NULL AND original_name IS NULL AND extension IS NULL AND state = 'ready') OR
        (kind = 'attachment' AND markdown IS NULL AND original_name IS NOT NULL AND extension IS NOT NULL)
    )
) STRICT;

CREATE INDEX documents_project ON documents(project_id, state, title);

CREATE TABLE tags (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    label TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
) STRICT;

CREATE TABLE document_tags (
    project_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    tag_key TEXT NOT NULL,
    PRIMARY KEY (project_id, document_id, tag_key),
    FOREIGN KEY (project_id, document_id) REFERENCES documents(project_id, id) ON DELETE CASCADE,
    FOREIGN KEY (project_id, tag_key) REFERENCES tags(project_id, key) ON DELETE CASCADE
) STRICT;
