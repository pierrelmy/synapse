CREATE TABLE course_view_preferences (
    course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
    grade_sort TEXT NOT NULL CHECK (grade_sort IN (
        'name-asc', 'name-desc', 'score-asc', 'score-desc',
        'date-asc', 'date-desc', 'weight-asc', 'weight-desc'
    ))
) STRICT;

CREATE TABLE planning_view_preferences (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    section TEXT NOT NULL CHECK (section IN ('taches', 'jalons')),
    view TEXT NOT NULL CHECK (view IN ('list', 'kanban', 'gantt')),
    PRIMARY KEY (project_id, section)
) STRICT;

CREATE TABLE grade_scenarios (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
    assumptions TEXT NOT NULL CHECK (json_valid(assumptions))
) STRICT;

CREATE INDEX grade_scenarios_course ON grade_scenarios(course_id);
