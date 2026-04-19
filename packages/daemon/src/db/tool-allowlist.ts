import type { Database } from "bun:sqlite";

export type Decision = "allow" | "deny";

export interface AllowlistEntry {
  id: number;
  tool_pattern: string;
  input_pattern: string | null;
  decision: Decision;
  created_at: number;
}

export class ToolAllowlistRepo {
  constructor(private db: Database) {}

  add(tool: string, input: string | null, decision: Decision): void {
    this.db.run(
      `INSERT OR IGNORE INTO tool_allowlist (tool_pattern, input_pattern, decision, created_at)
       VALUES (?, ?, ?, ?)`,
      [tool, input, decision, Date.now()],
    );
  }

  remove(id: number): void {
    this.db.run("DELETE FROM tool_allowlist WHERE id = ?", [id]);
  }

  list(): AllowlistEntry[] {
    return this.db
      .query<AllowlistEntry, []>(
        "SELECT * FROM tool_allowlist ORDER BY tool_pattern, decision, id",
      )
      .all();
  }

  match(tool: string, inputJson: string): Decision | null {
    const rows = this.db
      .query<AllowlistEntry, [string, string]>(
        "SELECT * FROM tool_allowlist WHERE tool_pattern = ? OR tool_pattern = ?",
      )
      .all(tool, "*");
    // Priority: exact input match > any-input match; deny > allow when same specificity.
    let match: AllowlistEntry | null = null;
    for (const row of rows) {
      const inputMatches =
        row.input_pattern === null || inputJson.includes(row.input_pattern);
      if (!inputMatches) continue;
      if (!match) {
        match = row;
        continue;
      }
      const curExact = row.input_pattern !== null;
      const prevExact = match.input_pattern !== null;
      if (curExact && !prevExact) match = row;
      else if (curExact === prevExact && row.decision === "deny") match = row;
    }
    return match?.decision ?? null;
  }
}
