-- Synced tables share four columns: id, seq (the value of the change counter
-- when the row was last written), updatedAt and deletedAt (a tombstone).
-- The other columns match packages/shared/src/model.ts.

CREATE TABLE meta (key TEXT PRIMARY KEY, value);
INSERT INTO meta (key, value) VALUES ('seq', 0), ('floor', 0);

CREATE TABLE users (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  name TEXT NOT NULL, isAdmin INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL
);
CREATE UNIQUE INDEX users_name ON users (lower(name)) WHERE deletedAt IS NULL;

CREATE TABLE settings (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  userId TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  name TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'charcoal', description TEXT NOT NULL DEFAULT '',
  view TEXT NOT NULL DEFAULT 'list', isInbox INTEGER NOT NULL DEFAULT 0, ownerId TEXT NOT NULL,
  archivedAt INTEGER, createdAt INTEGER NOT NULL
);
CREATE INDEX projects_seq ON projects (seq);

CREATE TABLE members (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  projectId TEXT NOT NULL, userId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  sortOrder REAL NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0,
  showCompleted INTEGER NOT NULL DEFAULT 0, joinedAt INTEGER NOT NULL
);
CREATE INDEX members_user ON members (userId);
CREATE INDEX members_project ON members (projectId);

CREATE TABLE sections (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  projectId TEXT NOT NULL, name TEXT NOT NULL, sortOrder REAL NOT NULL DEFAULT 0,
  collapsed INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL
);
CREATE INDEX sections_project ON sections (projectId);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  projectId TEXT NOT NULL, sectionId TEXT, parentId TEXT,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', priority INTEGER NOT NULL DEFAULT 4,
  labels TEXT NOT NULL DEFAULT '[]', dueDate TEXT, dueTime TEXT, recurrence TEXT, deadline TEXT,
  durationMin INTEGER, assigneeId TEXT, sortOrder REAL NOT NULL DEFAULT 0,
  collapsed INTEGER NOT NULL DEFAULT 0, completedAt INTEGER, completedBy TEXT,
  createdBy TEXT NOT NULL, createdAt INTEGER NOT NULL
);
CREATE INDEX tasks_project ON tasks (projectId, seq);
CREATE INDEX tasks_parent ON tasks (parentId);
CREATE INDEX tasks_due ON tasks (dueDate) WHERE dueDate IS NOT NULL AND completedAt IS NULL AND deletedAt IS NULL;

CREATE TABLE labels (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  userId TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'charcoal',
  sortOrder REAL NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX labels_user ON labels (userId);

CREATE TABLE filters (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  userId TEXT NOT NULL, name TEXT NOT NULL, query TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'charcoal',
  sortOrder REAL NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX filters_user ON filters (userId);

CREATE TABLE comments (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  projectId TEXT NOT NULL, taskId TEXT, userId TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
  attachment TEXT, createdAt INTEGER NOT NULL
);
CREATE INDEX comments_project ON comments (projectId, seq);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER,
  taskId TEXT NOT NULL, userId TEXT NOT NULL, kind TEXT NOT NULL, at TEXT, minutesBefore INTEGER,
  fireAt INTEGER, firedAt INTEGER
);
CREATE INDEX reminders_user ON reminders (userId);
CREATE INDEX reminders_task ON reminders (taskId);
CREATE INDEX reminders_fire ON reminders (fireAt) WHERE firedAt IS NULL AND deletedAt IS NULL;

-- Not synced ---------------------------------------------------------------

-- One row per client install: the last mutation id applied, so a retried
-- push is not applied twice.
CREATE TABLE clients (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, lastMid INTEGER NOT NULL DEFAULT 0, seenAt INTEGER NOT NULL
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, userId TEXT NOT NULL,
  projectId TEXT, taskId TEXT, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', extra TEXT
);
CREATE INDEX activity_project ON activity (projectId, id);
CREATE INDEX activity_user ON activity (userId, kind, at);

CREATE TABLE credentials (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, publicKey TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT, rpId TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL, lastUsedAt INTEGER
);
CREATE INDEX credentials_user ON credentials (userId);

CREATE TABLE recovery_codes (
  hash TEXT PRIMARY KEY, userId TEXT NOT NULL, usedAt INTEGER
);
CREATE INDEX recovery_user ON recovery_codes (userId);

-- Invite and reset links. userId is null for an invite (the account does not exist yet).
CREATE TABLE enroll_tokens (
  hash TEXT PRIMARY KEY, kind TEXT NOT NULL, userId TEXT, name TEXT, isAdmin INTEGER NOT NULL DEFAULT 0,
  createdBy TEXT, createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, usedAt INTEGER
);

CREATE TABLE challenges (
  id TEXT PRIMARY KEY, challenge TEXT NOT NULL, rpId TEXT NOT NULL, userId TEXT, data TEXT, expiresAt INTEGER NOT NULL
);

-- Logins. kind: web, app, api (personal token) or oauth (issued to an MCP client).
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY, id TEXT NOT NULL, userId TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'rw', clientId TEXT, refreshHash TEXT, createdAt INTEGER NOT NULL,
  lastUsedAt INTEGER NOT NULL, expiresAt INTEGER
);
CREATE UNIQUE INDEX sessions_id ON sessions (id);
CREATE INDEX sessions_user ON sessions (userId);
CREATE INDEX sessions_refresh ON sessions (refreshHash) WHERE refreshHash IS NOT NULL;

CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, redirectUris TEXT NOT NULL, createdAt INTEGER NOT NULL
);
CREATE TABLE oauth_codes (
  hash TEXT PRIMARY KEY, clientId TEXT NOT NULL, userId TEXT NOT NULL, redirectUri TEXT NOT NULL,
  scope TEXT NOT NULL, challenge TEXT NOT NULL, resource TEXT, expiresAt INTEGER NOT NULL
);

CREATE TABLE push_endpoints (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, sessionId TEXT, kind TEXT NOT NULL, endpoint TEXT NOT NULL,
  p256dh TEXT, auth TEXT, createdAt INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_user ON push_endpoints (userId);
CREATE UNIQUE INDEX push_endpoint ON push_endpoints (endpoint);

CREATE TABLE link_titles (
  url TEXT PRIMARY KEY, title TEXT, fetchedAt INTEGER NOT NULL
);

CREATE TABLE webhooks (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, createdAt INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX webhooks_user ON webhooks (userId);
