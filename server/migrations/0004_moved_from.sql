-- Where a task (and its comments) last moved from. Members of that project
-- who can't see the new one are sent the row as deleted, so their devices
-- stop showing it.
ALTER TABLE tasks ADD COLUMN movedFrom TEXT;
ALTER TABLE comments ADD COLUMN movedFrom TEXT;
