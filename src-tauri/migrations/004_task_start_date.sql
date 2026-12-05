ALTER TABLE tasks ADD COLUMN start_date TEXT CHECK (
    start_date IS NULL OR (
        length(start_date) = 10
        AND coalesce(date(start_date, '+0 days') = start_date, 0)
        AND (due_date IS NULL OR start_date <= due_date)
    )
);
