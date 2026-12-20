-- "Show completed tasks" per section, shared by the project's members like
-- the project-wide switch. The section's completed tasks are listed when
-- either is on.
ALTER TABLE sections ADD COLUMN showCompleted INTEGER NOT NULL DEFAULT 0;
