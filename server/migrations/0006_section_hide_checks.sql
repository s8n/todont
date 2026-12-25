-- "Hide checkboxes" per section, shared by the project's members: for board
-- columns and lists that hold notes or cards rather than things to tick off.
ALTER TABLE sections ADD COLUMN hideChecks INTEGER NOT NULL DEFAULT 0;
