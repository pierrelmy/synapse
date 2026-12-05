-- Percentages are stored in hundredths of a percentage point.
CREATE TABLE courses (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
    pass_threshold INTEGER CHECK (pass_threshold BETWEEN 0 AND 10000)
) STRICT;

CREATE TABLE grades (
    id TEXT PRIMARY KEY NOT NULL,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
    score INTEGER CHECK (score BETWEEN 0 AND 10000),
    weight INTEGER NOT NULL CHECK (weight BETWEEN 0 AND 10000),
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    CHECK ((project_id IS NOT NULL) + (milestone_id IS NOT NULL) + (task_id IS NOT NULL) <= 1)
) STRICT;

CREATE INDEX grades_course ON grades(course_id);
CREATE INDEX grades_project ON grades(project_id);
CREATE INDEX grades_milestone ON grades(milestone_id);
CREATE INDEX grades_task ON grades(task_id);
