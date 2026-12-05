CREATE TABLE cloud_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    scope TEXT,
    device TEXT NOT NULL,
    last_sync INTEGER,
    CHECK (enabled = 0 OR scope IS NOT NULL)
) STRICT;
INSERT INTO cloud_settings(id, device) VALUES (1, lower(hex(randomblob(16))));
