ALTER TABLE messages ADD COLUMN correlation_id TEXT;
ALTER TABLE messages ADD COLUMN source TEXT NOT NULL DEFAULT 'tg';
CREATE INDEX IF NOT EXISTS idx_messages_workspace_created ON messages(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_correlation ON messages(correlation_id);

CREATE TABLE IF NOT EXISTS tool_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  correlation_id TEXT,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  tool_name TEXT NOT NULL,
  args_summary TEXT,
  phase TEXT NOT NULL CHECK (phase IN ('start','progress','done','error')),
  duration_ms INTEGER,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tool_events_workspace_created ON tool_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_events_correlation ON tool_events(correlation_id);

CREATE TABLE IF NOT EXISTS uploads (
  file_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  name TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('tg','miniapp','agent')),
  workspace_id TEXT,
  created_at INTEGER NOT NULL
);

UPDATE config SET value = '3' WHERE key = 'schema_version';
