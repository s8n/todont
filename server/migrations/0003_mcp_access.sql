-- What AI assistants (MCP connections) may do in a project, per member:
-- 'rw' read and write, 'ro' read only, 'none' not see it at all.
ALTER TABLE members ADD COLUMN mcpAccess TEXT NOT NULL DEFAULT 'rw';
