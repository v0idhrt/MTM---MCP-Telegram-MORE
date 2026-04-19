ALTER TABLE tool_events ADD COLUMN agent_label TEXT;
ALTER TABLE tool_events ADD COLUMN is_important INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tool_events_ws_agent
  ON tool_events(workspace_id, agent, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  agent_label TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  stop_reason TEXT,
  total_tool_calls INTEGER NOT NULL DEFAULT 0,
  UNIQUE(workspace_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_sessions_active
  ON agent_sessions(workspace_id, finished_at);

UPDATE config SET value = '5' WHERE key = 'schema_version';
