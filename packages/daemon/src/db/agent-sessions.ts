import type { Database } from "bun:sqlite";

export interface AgentSessionUpsert {
  workspaceId: string;
  sessionId: string;
  agent: string;
  parentAgent?: string | null;
  agentLabel?: string | null;
}

export interface AgentSessionRow {
  id: number;
  workspace_id: string;
  session_id: string;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  started_at: number;
  finished_at: number | null;
  stop_reason: "success" | "error" | "interrupted" | null;
  total_tool_calls: number;
}

export class AgentSessionsRepo {
  constructor(private db: Database) {}

  upsert(i: AgentSessionUpsert): AgentSessionRow {
    const now = Date.now();
    this.db.run(
      `INSERT INTO agent_sessions
         (workspace_id, session_id, agent, parent_agent, agent_label, started_at, total_tool_calls)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(workspace_id, session_id) DO UPDATE SET
         agent_label = COALESCE(excluded.agent_label, agent_label),
         parent_agent = COALESCE(excluded.parent_agent, parent_agent)`,
      [i.workspaceId, i.sessionId, i.agent, i.parentAgent ?? null, i.agentLabel ?? null, now],
    );
    const row = this.getBySessionId(i.workspaceId, i.sessionId);
    if (!row) throw new Error("agent_sessions upsert failed");
    return row;
  }

  incrementToolCalls(workspaceId: string, sessionId: string): void {
    this.db.run(
      `UPDATE agent_sessions SET total_tool_calls = total_tool_calls + 1
       WHERE workspace_id = ? AND session_id = ?`,
      [workspaceId, sessionId],
    );
  }

  finish(
    workspaceId: string,
    sessionId: string,
    stopReason: "success" | "error" | "interrupted",
    totalToolCalls: number,
  ): void {
    this.db.run(
      `UPDATE agent_sessions
         SET finished_at = ?, stop_reason = ?, total_tool_calls = ?
       WHERE workspace_id = ? AND session_id = ?`,
      [Date.now(), stopReason, totalToolCalls, workspaceId, sessionId],
    );
  }

  getBySessionId(workspaceId: string, sessionId: string): AgentSessionRow | null {
    return (
      this.db
        .query<AgentSessionRow, [string, string]>(
          `SELECT * FROM agent_sessions WHERE workspace_id = ? AND session_id = ?`,
        )
        .get(workspaceId, sessionId) ?? null
    );
  }

  listActive(workspaceId: string): AgentSessionRow[] {
    return this.db
      .query<AgentSessionRow, [string]>(
        `SELECT * FROM agent_sessions
         WHERE workspace_id = ? AND finished_at IS NULL
         ORDER BY started_at ASC`,
      )
      .all(workspaceId);
  }
}
