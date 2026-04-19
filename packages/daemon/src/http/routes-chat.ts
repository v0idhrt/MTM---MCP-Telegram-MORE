import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { MessagesRepo } from "../db/messages";
import type { ToolEventsRepo, ToolEventRow } from "../db/tool-events";
import { WorkspacesRepo } from "../db/workspaces";
import { jwtAuth } from "./middleware";
import { rowToMessage } from "../chat/dispatcher";
import type { ChatDispatcher } from "../chat/dispatcher";
import type { ChatAttachment, ChatToolEvent, InboundAttachment, InboundMessage } from "@mcp-tg/shared";
import type { UploadsService } from "../uploads";

export interface ChatRoutesDeps {
  db: Database;
  jwt: JwtService;
  messages: MessagesRepo;
  toolEvents: ToolEventsRepo;
  dispatcher: ChatDispatcher;
  sendToWorkspace: (workspaceId: string, payload: InboundMessage) => Promise<boolean>;
  uploads: UploadsService;
}

function toolRowToEvent(r: ToolEventRow): ChatToolEvent {
  return {
    id: r.id,
    workspace_id: r.workspace_id,
    correlation_id: r.correlation_id,
    agent: r.agent,
    parent_agent: r.parent_agent,
    tool_name: r.tool_name,
    args_summary: r.args_summary,
    phase: r.phase,
    duration_ms: r.duration_ms,
    detail: r.detail,
    ts: r.created_at,
  };
}

export function chatRoutes(deps: ChatRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));
  const ws = new WorkspacesRepo(deps.db);

  r.get("/workspaces/:id/messages", (c) => {
    const id = c.req.param("id");
    if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
    const cursor = c.req.query("cursor") ?? null;
    const limit = Number(c.req.query("limit") ?? "50");
    const msgPage = deps.messages.page(id, cursor, limit);
    const tePage = deps.toolEvents.page(id, cursor, limit);
    return c.json({
      messages: msgPage.items.map(rowToMessage),
      tool_events: tePage.items.map(toolRowToEvent),
      next_cursor: msgPage.next_cursor ?? tePage.next_cursor,
    });
  });

  r.post("/workspaces/:id/send", async (c) => {
    const id = c.req.param("id");
    if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
    const body = (await c.req.json().catch(() => null)) as
      | { text?: string; attachments?: ChatAttachment[]; correlation_id?: string; chat_id?: string }
      | null;
    if (!body || (!body.text && !(body.attachments?.length))) {
      return c.json({ error: "text or attachments required" }, 400);
    }
    const filesJson = body.attachments?.length
      ? JSON.stringify(body.attachments)
      : undefined;
    const row = deps.dispatcher.recordInbound({
      workspaceId: id,
      chatId: body.chat_id ?? "miniapp",
      text: body.text,
      filesJson,
      source: "miniapp",
      correlationId: body.correlation_id,
    });
    let inboundAttachments: InboundAttachment[] | undefined;
    if (body.attachments?.length) {
      const out: InboundAttachment[] = [];
      for (const a of body.attachments) {
        const path = deps.uploads.pathOf(a.file_id);
        if (!path) continue;
        const item: InboundAttachment = { file_id: a.file_id, path, size: a.size };
        if (a.mime !== undefined) item.mime = a.mime;
        if (a.name !== undefined) item.name = a.name;
        out.push(item);
      }
      if (out.length > 0) inboundAttachments = out;
    }
    await deps.sendToWorkspace(id, {
      chat_id: row.chat_id,
      message_id: row.id,
      user_id: 0,
      text: row.text ?? undefined,
      ts: row.created_at,
      attachments: inboundAttachments,
    });
    return c.json({ id: row.id, ts: row.created_at });
  });

  return r;
}
