import type { Database } from "bun:sqlite";
import type { Task, TaskSnapshot } from "@mcp-tg/shared";

interface Row {
  workspace_id: string;
  tasks_json: string;
  updated_at: number;
}

function toSnapshot(row: Row): TaskSnapshot {
  return {
    workspace_id: row.workspace_id,
    tasks: JSON.parse(row.tasks_json) as Task[],
    updated_at: row.updated_at,
  };
}

export class TasksRepo {
  constructor(private db: Database) {}

  upsert(workspaceId: string, tasks: Task[]): TaskSnapshot {
    const updatedAt = Date.now();
    this.db.run(
      `INSERT INTO tasks_snapshot (workspace_id, tasks_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET
         tasks_json = excluded.tasks_json,
         updated_at = excluded.updated_at`,
      [workspaceId, JSON.stringify(tasks), updatedAt],
    );
    return { workspace_id: workspaceId, tasks, updated_at: updatedAt };
  }

  getLatest(workspaceId: string): TaskSnapshot | null {
    const row = this.db
      .query<Row, [string]>("SELECT * FROM tasks_snapshot WHERE workspace_id = ?")
      .get(workspaceId);
    return row ? toSnapshot(row) : null;
  }
}
