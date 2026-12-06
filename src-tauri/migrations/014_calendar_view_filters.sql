ALTER TABLE calendar_settings ADD COLUMN view TEXT NOT NULL DEFAULT 'month'
    CHECK (view IN ('month', 'week', 'day'));
ALTER TABLE calendar_settings ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
ALTER TABLE calendar_settings ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
