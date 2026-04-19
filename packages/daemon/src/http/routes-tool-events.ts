import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { WsHub } from "../ws/hub";
import type { ToolEventsRepo } from "../db/tool-events";
import type { AgentSessionsRepo } from "../db/agent-sessions";
import type { StatusEventsRepo } from "../db/status-events";
import { WorkspacesRepo } from "../db/workspaces";
import { jwtAuth, hookTokenAuth } from "./middleware";
import { emitAutoStatus } from "../status-emit";
import {
  isImportantTool,
  summarizeToolInput,
  type HookEventPayload,
} from "@mcp-tg/shared";

export interface ToolEventsRoutesDeps {
  db: Database;
  jwt: JwtService;
  hub: WsHub;
  hookToken: string | null;
  tools: ToolEventsRepo;
  sessions: AgentSessionsRepo;
  statusEvents: StatusEventsRepo;
}

function shortAgent(sessionId: string): string {
  return sessionId.length > 8 ? sessionId.slice(-8) : sessionId;
}

function parentAgent(payload: HookEventPayload): string {
  const p = payload.parent_session_id;
  if (!p) return "main";
  return shortAgent(p);
}

function buildAgentStateSnapshot(
  workspaceId: string,
  sessions: AgentSessionsRepo,
  activeTool: { sessionId: string; toolName: string; argsSummary: string | null; startedAt: number } | null,
) {
  return {
    workspace_id: workspaceId,
    active_sessions: sessions.listActive(workspaceId).map((s) => {
      const current =
        activeTool && s.session_id === activeTool.sessionId
          ? { tool_name: activeTool.toolName, args_summary: activeTool.argsSummary, started_at: activeTool.startedAt }
          : null;
      return {
        agent: s.agent,
        agent_label: s.agent_label,
        parent_agent: s.parent_agent,
        started_at: s.started_at,
        current_tool: current,
      };
    }),
  };
}

export function toolEventsRoutes(deps: ToolEventsRoutesDeps): Hono {
  const app = new Hono();
  const workspaces = new WorkspacesRepo(deps.db);

  if (deps.hookToken) {
    app.post("/hook/tool-events", hookTokenAuth(deps.hookToken), async (c) => {
      let body: HookEventPayload;
      try {
        body = (await c.req.json()) as HookEventPayload;
      } catch {
        return c.json({ error: "bad request" }, 400);
      }
      if (!body.event || !body.workspace_slug || !body.session_id) {
        return c.json({ error: "bad request" }, 400);
      }
      if (body.event !== "PreToolUse" && body.event !== "PostToolUse" && body.event !== "SubagentStop") {
        return c.json({ error: "unknown event" }, 400);
      }
      const ws = workspaces.getById(body.workspace_slug);
      if (!ws) return c.json({ error: "not found" }, 404);

      const agent = shortAgent(body.session_id);
      const parent = parentAgent(body);

      if (body.event === "SubagentStop") {
        deps.sessions.finish(
          ws.id,
          body.session_id,
          body.stop_reason ?? "success",
          body.total_tool_calls ?? 0,
        );
        deps.hub.broadcastAgentState(ws.id, buildAgentStateSnapshot(ws.id, deps.sessions, null));
        return c.body(null, 204);
      }

      if (!body.tool_name) {
        return c.json({ error: "bad request: tool_name required" }, 400);
      }

      deps.sessions.upsert({
        workspaceId: ws.id,
        sessionId: body.session_id,
        agent,
        parentAgent: parent,
        agentLabel: body.agent_label ?? null,
      });

      const correlationId = body.tool_use_id ? `${body.session_id}:${body.tool_use_id}` : null;
      const important = isImportantTool(body.tool_name);
      const errored =
        body.event === "PostToolUse" &&
        body.tool_response != null &&
        typeof body.tool_response === "object" &&
        typeof (body.tool_response as { error?: unknown }).error === "string";
      const phase: "start" | "done" | "error" =
        body.event === "PreToolUse" ? "start" : errored ? "error" : "done";

      const row = deps.tools.insert({
        workspaceId: ws.id,
        correlationId: correlationId ?? undefined,
        agent,
        parentAgent: parent,
        agentLabel: body.agent_label ?? null,
        toolName: body.tool_name,
        argsSummary: summarizeToolInput(body.tool_name, body.tool_input) ?? undefined,
        phase,
        durationMs: body.duration_ms ?? undefined,
        detail: errored
          ? String((body.tool_response as { error: string }).error).slice(0, 200)
          : undefined,
        isImportant: important,
      });

      if (body.event === "PostToolUse") {
        deps.sessions.incrementToolCalls(ws.id, body.session_id);
      }

      if (important) {
        emitAutoStatus(deps.statusEvents, deps.hub, ws.id, {
          kind: "tool",
          phase,
          title: body.tool_name,
          detail: row.args_summary ?? undefined,
          correlation_id: correlationId ?? undefined,
          agent,
          parent_agent: parent,
        });
      }

      deps.hub.broadcastToolEvent(ws.id, {
        id: row.id,
        workspace_id: row.workspace_id,
        correlation_id: row.correlation_id,
        agent: row.agent,
        parent_agent: row.parent_agent,
        agent_label: row.agent_label,
        tool_name: row.tool_name,
        args_summary: row.args_summary,
        phase: row.phase,
        duration_ms: row.duration_ms,
        detail: row.detail,
        is_important: row.is_important === 1,
        created_at: row.created_at,
      });

      deps.hub.broadcastAgentState(
        ws.id,
        buildAgentStateSnapshot(
          ws.id,
          deps.sessions,
          phase === "start"
            ? {
                sessionId: body.session_id,
                toolName: row.tool_name,
                argsSummary: row.args_summary,
                startedAt: row.created_at,
              }
            : null,
        ),
      );

      return c.body(null, 204);
    });
  } else {
    app.post("/hook/tool-events", (c) => c.json({ error: "not found" }, 404));
  }

  app.get("/workspaces/:id/agent-sessions", jwtAuth(deps.jwt), (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const active = c.req.query("active") === "true";
    const sessions = active
      ? deps.sessions.listActive(id)
      : [];
    return c.json({ sessions });
  });

  app.get("/workspaces/:id/tool-events", jwtAuth(deps.jwt), (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const agent = c.req.query("agent");
    const limit = Math.min(parseInt(c.req.query("limit") ?? "50", 10), 200);
    const cursor = c.req.query("cursor") ?? null;
    const page = agent
      ? deps.tools.listByAgent(id, agent, cursor, limit)
      : deps.tools.page(id, cursor, limit);
    return c.json({ events: page.items, next_cursor: page.next_cursor });
  });

  return app;
}
