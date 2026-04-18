import { Database } from "bun:sqlite";

export type MessageSource = "tg" | "miniapp" | "agent";

interface InboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  userText?: string;
  filesJson?: string;
  replyToTgId?: number;
  source?: MessageSource;
  correlationId?: string;
}

interface OutboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  replyToTgId?: number;
  correlationId?: string;
}

export interface MessageRow {
  id: number;
  workspace_id: string;
  direction: "inbound" | "outbound";
  chat_id: string;
  tg_message_id: number | null;
  text: string | null;
  files_json: string | null;
  agent: string | null;
  reply_to_tg_id: number | null;
  source: MessageSource;
  correlation_id: string | null;
  created_at: number;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export class MessagesRepo {
  constructor(private db: Database) {}

  insertInbound(i: InboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, reply_to_tg_id, source, correlation_id, created_at)
       VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId, i.chatId, i.tgMessageId,
        i.userText ?? null, i.filesJson ?? null, i.replyToTgId ?? null,
        i.source ?? "tg", i.correlationId ?? null, Date.now(),
      ],
    );
    return Number(r.lastInsertRowid);
  }

  insertOutbound(o: OutboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, agent, reply_to_tg_id, source, correlation_id, created_at)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, 'agent', ?, ?)`,
      [
        o.workspaceId, o.chatId, o.tgMessageId,
        o.text ?? null, o.filesJson ?? null, o.agent, o.replyToTgId ?? null,
        o.correlationId ?? null, Date.now(),
      ],
    );
    return Number(r.lastInsertRowid);
  }

  findByCorrelation(correlationId: string): MessageRow | null {
    return (
      this.db
        .query<MessageRow, [string]>(
          "SELECT * FROM messages WHERE correlation_id = ? LIMIT 1",
        )
        .get(correlationId) ?? null
    );
  }

  byId(id: number): MessageRow | null {
    return (
      this.db
        .query<MessageRow, [number]>("SELECT * FROM messages WHERE id = ?")
        .get(id) ?? null
    );
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<MessageRow> {
    const cap = Math.max(1, Math.min(limit, 200));
    const where = cursor
      ? "WHERE workspace_id = ? AND id < ?"
      : "WHERE workspace_id = ?";
    const args: (string | number)[] = cursor
      ? [workspaceId, Number(cursor)]
      : [workspaceId];
    const rows = this.db
      .query<MessageRow, never[]>(
        `SELECT * FROM messages ${where} ORDER BY id DESC LIMIT ${cap + 1}`,
      )
      .all(...args as never[]);
    const ordered = rows.slice(0, cap).reverse();
    const next = rows.length > cap ? String(rows[cap - 1]!.id) : null;
    return { items: ordered, next_cursor: next };
  }

  listByWorkspace(workspaceId: string, limit: number): MessageRow[] {
    return this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(workspaceId, limit);
  }
}
