import { Database } from "bun:sqlite";
import type { WorkspaceSummary } from "@mcp-tg/shared";

interface ConnectInput {
  id: string;
  name: string;
  projectPath: string;
  sessionToken: string;
}

interface Row {
  id: string;
  name: string;
  project_path: string;
  session_token: string | null;
  last_seen_at: number | null;
  created_at: number;
}

function toSummary(row: Row, defaultId?: string | null): WorkspaceSummary {
  return {
    id: row.id,
    name: row.name,
    project_path: row.project_path,
    online: row.session_token !== null,
    last_seen_at: row.last_seen_at ?? 0,
    is_default: defaultId === row.id
  };
}

export class WorkspacesRepo {
  constructor(private db: Database) {}

  upsertOnConnect(input: ConnectInput): WorkspaceSummary {
    const now = Date.now();
    this.db.run(
      `INSERT INTO workspaces (id, name, project_path, session_token, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         session_token = excluded.session_token,
         last_seen_at = excluded.last_seen_at,
         project_path = excluded.project_path,
         name = excluded.name`,
      [input.id, input.name, input.projectPath, input.sessionToken, now, now]
    );
    return this.getById(input.id)!;
  }

  markOffline(id: string): void {
    this.db.run(
      "UPDATE workspaces SET session_token = NULL, last_seen_at = ? WHERE id = ?",
      [Date.now(), id]
    );
  }

  touchSeen(id: string): void {
    this.db.run("UPDATE workspaces SET last_seen_at = ? WHERE id = ?", [Date.now(), id]);
  }

  getById(id: string): WorkspaceSummary | null {
    const row = this.db.query<Row, [string]>("SELECT * FROM workspaces WHERE id = ?").get(id);
    return row ? toSummary(row) : null;
  }

  list(defaultId?: string | null): WorkspaceSummary[] {
    const rows = this.db
      .query<Row, []>("SELECT * FROM workspaces ORDER BY last_seen_at DESC NULLS LAST, id DESC")
      .all();
    return rows.map((r) => toSummary(r, defaultId));
  }
}
