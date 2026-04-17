CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_path TEXT NOT NULL UNIQUE,
  session_token TEXT,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  chat_id TEXT NOT NULL,
  tg_message_id INTEGER,
  text TEXT,
  files_json TEXT,
  agent TEXT,
  reply_to_tg_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_workspace ON messages(workspace_id);

CREATE TABLE IF NOT EXISTS status_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  correlation_id TEXT,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  phase TEXT NOT NULL CHECK (phase IN ('start','progress','waiting','done','error')),
  title TEXT NOT NULL,
  detail TEXT,
  progress REAL,
  tags_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_status_workspace_created ON status_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_status_correlation ON status_events(correlation_id);

CREATE TABLE IF NOT EXISTS allowlist (
  tg_user_id INTEGER PRIMARY KEY,
  username TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT
);

INSERT OR IGNORE INTO config (key, value) VALUES ('schema_version', '1');
INSERT OR IGNORE INTO config (key, value) VALUES ('policy', 'pairing');
INSERT OR IGNORE INTO config (key, value) VALUES ('tunnel_provider', 'cloudflared');
INSERT OR IGNORE INTO config (key, value) VALUES ('status_retention_days', '30');
