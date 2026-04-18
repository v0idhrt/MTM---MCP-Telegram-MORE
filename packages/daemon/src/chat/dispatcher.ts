import type { ChatMessage } from "@mcp-tg/shared";
import type { MessageRow, MessagesRepo, MessageSource } from "../db/messages";
import type { WsHub } from "../ws/hub";

export interface InboundArgs {
  workspaceId: string;
  chatId: string;
  text?: string;
  filesJson?: string;
  tgMessageId?: number;
  source: MessageSource;
  correlationId?: string;
  replyToTgId?: number;
}

export interface OutboundArgs {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  correlationId?: string;
  replyToTgId?: number;
}

export interface ChatDispatcherDeps {
  messages: MessagesRepo;
  hub: WsHub;
}

export class ChatDispatcher {
  constructor(private deps: ChatDispatcherDeps) {}

  recordInbound(a: InboundArgs): MessageRow {
    if (a.correlationId) {
      const existing = this.deps.messages.findByCorrelation(a.correlationId);
      if (existing) return existing;
    }
    const id = this.deps.messages.insertInbound({
      workspaceId: a.workspaceId, chatId: a.chatId, tgMessageId: a.tgMessageId ?? 0,
      userText: a.text, filesJson: a.filesJson, source: a.source,
      correlationId: a.correlationId, replyToTgId: a.replyToTgId,
    });
    const row = this.deps.messages.byId(id);
    if (!row) throw new Error("insert failed");
    this.deps.hub.broadcastChatEvent(a.workspaceId, {
      type: "message.appended", workspace_id: a.workspaceId, kind: "message",
      message: rowToMessage(row),
    });
    return row;
  }

  recordOutbound(a: OutboundArgs): MessageRow {
    if (a.correlationId) {
      const existing = this.deps.messages.findByCorrelation(a.correlationId);
      if (existing) return existing;
    }
    const id = this.deps.messages.insertOutbound({
      workspaceId: a.workspaceId, chatId: a.chatId, tgMessageId: a.tgMessageId,
      text: a.text, filesJson: a.filesJson, agent: a.agent,
      correlationId: a.correlationId, replyToTgId: a.replyToTgId,
    });
    const row = this.deps.messages.byId(id);
    if (!row) throw new Error("insert failed");
    this.deps.hub.broadcastChatEvent(a.workspaceId, {
      type: "message.appended", workspace_id: a.workspaceId, kind: "message",
      message: rowToMessage(row),
    });
    return row;
  }
}

export function rowToMessage(r: MessageRow): ChatMessage {
  return {
    id: r.id,
    workspace_id: r.workspace_id,
    direction: r.direction,
    text: r.text,
    agent: r.agent,
    ts: r.created_at,
    source: r.source,
    correlation_id: r.correlation_id,
    attachments: r.files_json ? safeParseAttachments(r.files_json) : [],
    reply_to_id: undefined,
  };
}

function safeParseAttachments(json: string): ChatMessage["attachments"] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ChatMessage["attachments"]) : [];
  } catch {
    return [];
  }
}
