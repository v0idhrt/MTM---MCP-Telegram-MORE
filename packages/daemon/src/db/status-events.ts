import { Database } from "bun:sqlite";
import type { StatusEventInput, StatusEventRecord } from "@mcp-tg/shared";

interface Row {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  phase: StatusEventRecord["phase"];
  title: string;
  detail: string | null;
  progress: number | null;
  tags_json: string | null;
  created_at: number;
}

function toRecord(row: Row): StatusEventRecord {
  const allTags = row.tags_json ? (JSON.parse(row.tags_json) as string[]) : undefined;
  let kind: StatusEventRecord["kind"] = undefined;
  let tags: string[] | undefined = allTags;
  if (allTags) {
    const kindTag = allTags.find((t) => t.startsWith("kind:"));
    if (kindTag) {
      const v = kindTag.slice(5);
      if (v === "tool" || v === "approval" || v === "system") kind = v;
      tags = allTags.filter((t) => !t.startsWith("kind:"));
      if (tags.length === 0) tags = undefined;
    }
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    correlation_id: row.correlation_id ?? undefined,
    agent: row.agent,
    parent_agent: row.parent_agent ?? undefined,
    phase: row.phase,
    title: row.title,
    detail: row.detail ?? undefined,
    progress: row.progress ?? undefined,
    tags,
    kind,
    created_at: row.created_at,
  };
}

export class StatusEventsRepo {
  constructor(private db: Database) {}

  insert(workspaceId: string, input: StatusEventInput): StatusEventRecord {
    const now = Date.now();
    const agent = input.agent ?? "main";
    const result = this.db.run(
      `INSERT INTO status_events
        (workspace_id, correlation_id, agent, parent_agent, phase, title, detail, progress, tags_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        workspaceId,
        input.correlation_id ?? null,
        agent,
        input.parent_agent ?? null,
        input.phase,
        input.title,
        input.detail ?? null,
        input.progress ?? null,
        input.tags ? JSON.stringify(input.tags) : null,
        now
      ]
    );
    const row = this.db
      .query<Row, [number | bigint]>("SELECT * FROM status_events WHERE id = ?")
      .get(result.lastInsertRowid)!;
    return toRecord(row);
  }

  listRecent(workspaceId: string, limit: number): StatusEventRecord[] {
    const rows = this.db
      .query<Row, [string, number]>(
        "SELECT * FROM status_events WHERE workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
      )
      .all(workspaceId, limit);
    return rows.map(toRecord);
  }

  purgeOlderThan(cutoffMs: number): number {
    const result = this.db.run("DELETE FROM status_events WHERE created_at < ?", [cutoffMs]);
    return Number(result.changes);
  }
}
