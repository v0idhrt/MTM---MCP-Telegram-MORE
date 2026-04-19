import type { Database } from "bun:sqlite";
import type { Decision } from "./tool-allowlist";

export interface ApprovalRow {
  id: string;
  tool_name: string;
  tool_input_json: string;
  session_id: string | null;
  tg_chat_id: string | null;
  tg_message_id: number | null;
  decision: Decision | "timeout" | null;
  created_at: number;
  resolved_at: number | null;
}

export class ApprovalsRepo {
  constructor(private db: Database) {}

  create(row: Omit<ApprovalRow, "decision" | "resolved_at" | "tg_chat_id" | "tg_message_id"> & {
    tg_chat_id?: string;
    tg_message_id?: number;
  }): void {
    this.db.run(
      `INSERT INTO approvals (id, tool_name, tool_input_json, session_id, tg_chat_id, tg_message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.tool_name,
        row.tool_input_json,
        row.session_id,
        row.tg_chat_id ?? null,
        row.tg_message_id ?? null,
        row.created_at,
      ],
    );
  }

  setMessage(id: string, chatId: string, messageId: number): void {
    this.db.run(
      "UPDATE approvals SET tg_chat_id = ?, tg_message_id = ? WHERE id = ?",
      [chatId, messageId, id],
    );
  }

  resolve(id: string, decision: Decision | "timeout"): void {
    this.db.run(
      "UPDATE approvals SET decision = ?, resolved_at = ? WHERE id = ? AND decision IS NULL",
      [decision, Date.now(), id],
    );
  }

  get(id: string): ApprovalRow | null {
    return (
      this.db
        .query<ApprovalRow, [string]>("SELECT * FROM approvals WHERE id = ?")
        .get(id) ?? null
    );
  }
}
