import { Database } from "bun:sqlite";

interface InboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  userText?: string;
  filesJson?: string;
  replyToTgId?: number;
}
interface OutboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  replyToTgId?: number;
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
  created_at: number;
}

export class MessagesRepo {
  constructor(private db: Database) {}

  insertInbound(i: InboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, reply_to_tg_id, created_at)
       VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?)`,
      [i.workspaceId, i.chatId, i.tgMessageId, i.userText ?? null, i.filesJson ?? null, i.replyToTgId ?? null, Date.now()]
    );
    return Number(r.lastInsertRowid);
  }

  insertOutbound(o: OutboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, agent, reply_to_tg_id, created_at)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?)`,
      [o.workspaceId, o.chatId, o.tgMessageId, o.text ?? null, o.filesJson ?? null, o.agent, o.replyToTgId ?? null, Date.now()]
    );
    return Number(r.lastInsertRowid);
  }

  listByWorkspace(workspaceId: string, limit: number): MessageRow[] {
    return this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?"
      )
      .all(workspaceId, limit);
  }
}
