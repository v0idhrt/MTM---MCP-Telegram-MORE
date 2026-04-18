import type { Database } from "bun:sqlite";
import type { Page } from "./messages";

export interface ToolEventInput {
  workspaceId: string;
  correlationId?: string;
  agent: string;
  parentAgent?: string;
  toolName: string;
  argsSummary?: string;
  phase: "start" | "progress" | "done" | "error";
  durationMs?: number;
  detail?: string;
}

export interface ToolEventRow {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: "start" | "progress" | "done" | "error";
  duration_ms: number | null;
  detail: string | null;
  created_at: number;
}

export class ToolEventsRepo {
  constructor(private db: Database) {}

  insert(i: ToolEventInput): ToolEventRow {
    const r = this.db.run(
      `INSERT INTO tool_events (workspace_id, correlation_id, agent, parent_agent, tool_name, args_summary, phase, duration_ms, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId, i.correlationId ?? null, i.agent, i.parentAgent ?? null,
        i.toolName, i.argsSummary ?? null, i.phase, i.durationMs ?? null,
        i.detail ?? null, Date.now(),
      ],
    );
    const row = this.db
      .query<ToolEventRow, [number]>("SELECT * FROM tool_events WHERE id = ?")
      .get(Number(r.lastInsertRowid));
    if (!row) throw new Error("insert failed");
    return row;
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<ToolEventRow> {
    const cap = Math.max(1, Math.min(limit, 200));
    const where = cursor
      ? "WHERE workspace_id = ? AND id < ?"
      : "WHERE workspace_id = ?";
    const args: (string | number)[] = cursor
      ? [workspaceId, Number(cursor)]
      : [workspaceId];
    const rows = this.db
      .query<ToolEventRow, never[]>(
        `SELECT * FROM tool_events ${where} ORDER BY id DESC LIMIT ${cap + 1}`,
      )
      .all(...args as never[]);
    const ordered = rows.slice(0, cap).reverse();
    const next = rows.length > cap ? String(rows[cap - 1]!.id) : null;
    return { items: ordered, next_cursor: next };
  }
}
