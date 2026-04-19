CREATE TABLE IF NOT EXISTS tool_allowlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_pattern TEXT NOT NULL,        -- e.g. "Bash", "Read", "*"
  input_pattern TEXT,                 -- optional; JSON substring or exact, NULL = any input
  decision TEXT NOT NULL CHECK (decision IN ('allow','deny')),
  created_at INTEGER NOT NULL,
  UNIQUE (tool_pattern, input_pattern, decision)
);
CREATE INDEX IF NOT EXISTS idx_tool_allowlist_tool ON tool_allowlist(tool_pattern);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  tool_name TEXT NOT NULL,
  tool_input_json TEXT NOT NULL,
  session_id TEXT,
  tg_chat_id TEXT,
  tg_message_id INTEGER,
  decision TEXT CHECK (decision IN ('allow','deny','timeout')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_approvals_created ON approvals(created_at DESC);

INSERT OR IGNORE INTO config (key, value) VALUES ('tg_approvals_enabled', 'false');
INSERT OR IGNORE INTO config (key, value) VALUES ('schema_version', '2');
UPDATE config SET value = '2' WHERE key = 'schema_version';
