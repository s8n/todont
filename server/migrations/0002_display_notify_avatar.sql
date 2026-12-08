-- "Show completed tasks" becomes a property of the project, shared by its
-- members, next to its layout. (members.showCompleted is no longer used.)
ALTER TABLE projects ADD COLUMN showCompleted INTEGER NOT NULL DEFAULT 0;

-- Per-project opt-in notifications, each member's own choice.
ALTER TABLE members ADD COLUMN notifyAdded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN notifyCompleted INTEGER NOT NULL DEFAULT 0;

-- Account pictures: small images kept in the database, so they need no R2.
-- users.avatarAt changes whenever the picture does, which tells clients to refetch.
ALTER TABLE users ADD COLUMN avatarAt INTEGER;
CREATE TABLE avatars (
  userId TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, updatedAt INTEGER NOT NULL
);
