CREATE TABLE tasks_snapshot (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tasks_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

UPDATE config SET value = '4' WHERE key = 'schema_version';
