CREATE TABLE grade_assessments (
    grade_id TEXT PRIMARY KEY NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('exam', 'submission')),
    start_time TEXT,
    time_zone TEXT NOT NULL,
    reminder_hours INTEGER CHECK (reminder_hours BETWEEN 1 AND 168)
) STRICT;

CREATE TABLE course_meeting_exceptions (
    meeting_id TEXT NOT NULL REFERENCES course_meetings(id) ON DELETE CASCADE,
    original_date TEXT NOT NULL,
    moved_date TEXT,
    start_time TEXT,
    end_time TEXT,
    PRIMARY KEY (meeting_id, original_date),
    CHECK ((moved_date IS NULL AND start_time IS NULL AND end_time IS NULL)
        OR (moved_date IS NOT NULL AND start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time))
) STRICT;
