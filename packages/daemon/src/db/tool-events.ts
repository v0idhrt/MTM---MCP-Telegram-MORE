import type { Database } from "bun:sqlite";
import { cursorPage, type Page } from "./cursor-page";

export interface ToolEventInput {
  workspaceId: string;
  correlationId?: string;
  agent: string;
  parentAgent?: string | null;
  agentLabel?: string | null;
  toolName: string;
  argsSummary?: string | null;
  phase: "start" | "progress" | "done" | "error";
  durationMs?: number;
  detail?: string | null;
  isImportant?: boolean;
}

export interface ToolEventRow {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: "start" | "progress" | "done" | "error";
  duration_ms: number | null;
  detail: string | null;
  is_important: number;
  created_at: number;
}

export class ToolEventsRepo {
  constructor(private db: Database) {}

  insert(i: ToolEventInput): ToolEventRow {
    const r = this.db.run(
      `INSERT INTO tool_events
        (workspace_id, correlation_id, agent, parent_agent, agent_label,
         tool_name, args_summary, phase, duration_ms, detail, is_important, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId,
        i.correlationId ?? null,
        i.agent,
        i.parentAgent ?? null,
        i.agentLabel ?? null,
        i.toolName,
        i.argsSummary ?? null,
        i.phase,
        i.durationMs ?? null,
        i.detail ?? null,
        i.isImportant ? 1 : 0,
        Date.now(),
      ],
    );
    const row = this.db
      .query<ToolEventRow, [number]>("SELECT * FROM tool_events WHERE id = ?")
      .get(Number(r.lastInsertRowid));
    if (!row) throw new Error("tool_events insert failed");
    return row;
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<ToolEventRow> {
    return cursorPage<ToolEventRow>(this.db, "tool_events", workspaceId, cursor, limit);
  }

  listByAgent(
    workspaceId: string,
    agent: string,
    cursor: string | null,
    limit: number,
  ): Page<ToolEventRow> {
    // Cursor format: "<created_at>:<id>" or null for first page.
    // We want events in DESC order; cursor defines "events strictly before this point".
    let rows: ToolEventRow[];
    if (cursor == null) {
      rows = this.db
        .query<ToolEventRow, [string, string, number]>(
          `SELECT * FROM tool_events
           WHERE workspace_id = ? AND agent = ?
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
        .all(workspaceId, agent, limit + 1);
    } else {
      const [curTsStr, curIdStr] = cursor.split(":");
      const curTs = Number(curTsStr);
      const curId = Number(curIdStr);
      rows = this.db
        .query<ToolEventRow, [string, string, number, number, number, number]>(
          `SELECT * FROM tool_events
           WHERE workspace_id = ? AND agent = ?
             AND (created_at < ? OR (created_at = ? AND id < ?))
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
        .all(workspaceId, agent, curTs, curTs, curId, limit + 1);
    }
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items,
      next_cursor: hasMore && last ? `${last.created_at}:${last.id}` : null,
    };
  }

  deleteOlderThan(cutoffMs: number): number {
    const r = this.db.run(`DELETE FROM tool_events WHERE created_at < ?`, [cutoffMs]);
    return Number(r.changes ?? 0);
  }
}
