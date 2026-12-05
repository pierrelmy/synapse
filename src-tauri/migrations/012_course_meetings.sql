CREATE TABLE course_meetings (
    id TEXT PRIMARY KEY NOT NULL,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL CHECK (end_date >= start_date),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL CHECK (end_time > start_time),
    time_zone TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('in_person', 'remote', 'hybrid')),
    interval_weeks INTEGER NOT NULL,
    weekdays INTEGER NOT NULL,
    CHECK ((interval_weeks = 0 AND weekdays = 0 AND end_date = start_date)
        OR (interval_weeks BETWEEN 1 AND 65535 AND weekdays BETWEEN 1 AND 127))
) STRICT;

CREATE INDEX course_meetings_by_course ON course_meetings(course_id, start_date);

CREATE TABLE calendar_hidden_courses (
    course_id TEXT PRIMARY KEY NOT NULL REFERENCES courses(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE calendar_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    show_all_courses INTEGER NOT NULL CHECK (show_all_courses IN (0, 1))
) STRICT;
