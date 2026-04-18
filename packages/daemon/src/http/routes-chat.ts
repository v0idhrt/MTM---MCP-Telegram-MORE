import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { MessagesRepo } from "../db/messages";
import type { ToolEventsRepo, ToolEventRow } from "../db/tool-events";
import { WorkspacesRepo } from "../db/workspaces";
import { jwtAuth } from "./middleware";
import { rowToMessage } from "../chat/dispatcher";
import type { ChatDispatcher } from "../chat/dispatcher";
import type { ToolEvent } from "@mcp-tg/shared";

export interface ChatRoutesDeps {
  db: Database;
  jwt: JwtService;
  messages: MessagesRepo;
  toolEvents: ToolEventsRepo;
  dispatcher?: ChatDispatcher;
}

function toolRowToEvent(r: ToolEventRow): ToolEvent {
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

  return r;
}
