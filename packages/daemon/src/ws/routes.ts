import type { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { randomUUID } from "node:crypto";
import type {
  DaemonToMcpMsg,
  McpToDaemonMsg,
  StatusEventInput,
} from "@mcp-tg/shared";
import type { JwtService } from "../auth/jwt";
import { WorkspacesRepo } from "../db/workspaces";
import { StatusEventsRepo } from "../db/status-events";
import { ToolEventsRepo } from "../db/tool-events";
import { emitAutoStatus } from "../status-emit";
import type { WsHub } from "./hub";

export function recordStatusAsToolEvent(
  repo: ToolEventsRepo,
  workspaceId: string,
  payload: StatusEventInput,
): void {
  const toolTag = payload.tags?.find((t) => t.startsWith("tool:"));
  if (!toolTag) return;
  const toolName = toolTag.slice(5);
  if (!toolName) return;
  if (
    payload.phase !== "start" &&
    payload.phase !== "done" &&
    payload.phase !== "error" &&
    payload.phase !== "progress"
  ) {
    return;
  }
  repo.insert({
    workspaceId,
    correlationId: payload.correlation_id,
    agent: payload.agent ?? "main",
    parentAgent: payload.parent_agent,
    toolName,
    argsSummary: payload.title,
    phase: payload.phase,
    detail: payload.detail,
  });
}

function summariseToolArgs(msg: McpToDaemonMsg): string | undefined {
  if (msg.type === "reply") {
    const text = msg.payload.text ?? "";
    return `chat=${msg.payload.chat_id} text=${text.slice(0, 40)}${text.length > 40 ? "…" : ""}`;
  }
  if (msg.type === "edit_message") return `chat=${msg.payload.chat_id} id=${msg.payload.message_id}`;
  if (msg.type === "react") return `chat=${msg.payload.chat_id} ${msg.payload.emoji}`;
  if (msg.type === "download_attachment") return `file=${msg.payload.file_id}`;
  if (msg.type === "screenshot") return msg.payload.monitor ? `monitor=${msg.payload.monitor}` : undefined;
  return undefined;
}

export interface McpCtx {
  kind: "mcp";
  workspaceId: string;
  sessionToken: string;
}

export interface MiniCtx {
  kind: "mini";
  workspaceId: string;
  userId: number;
  close?: () => void;
  toolSubTokens?: Set<number>;
}

export type WsCtx = McpCtx | MiniCtx;

export type ToolCallMsg = Extract<
  McpToDaemonMsg,
  { request_id: string }
>;

export interface WsDeps {
  db: Database;
  hub: WsHub;
  jwt: JwtService;
  onToolCall: (workspaceId: string, msg: ToolCallMsg) => Promise<void>;
  toolEvents?: ToolEventsRepo;
}

export function wsHandlers(deps: WsDeps) {
  const ws = new WorkspacesRepo(deps.db);
  const st = new StatusEventsRepo(deps.db);
  const teRepo = deps.toolEvents ?? new ToolEventsRepo(deps.db);

  return {
    async upgrade(req: Request): Promise<{ ctx: WsCtx } | null> {
      const url = new URL(req.url);

      if (url.pathname === "/mcp") {
        const workspace = url.searchParams.get("workspace");
        const token = url.searchParams.get("token");
        const path = url.searchParams.get("path");
        const name = url.searchParams.get("name") ?? workspace ?? "workspace";
        if (!workspace || !token || !path) return null;
        ws.upsertOnConnect({
          id: workspace,
          name,
          projectPath: path,
          sessionToken: token,
        });
        return { ctx: { kind: "mcp", workspaceId: workspace, sessionToken: token } };
      }

      if (url.pathname === "/ws") {
        const bearer = url.searchParams.get("token");
        const workspace = url.searchParams.get("workspace");
        if (!bearer || !workspace) return null;
        const claims = await deps.jwt.verify(bearer);
        if (!claims) return null;
        return {
          ctx: { kind: "mini", workspaceId: workspace, userId: claims.user_id },
        };
      }

      return null;
    },

    open(socket: ServerWebSocket<WsCtx>) {
      const ctx = socket.data;
      if (ctx.kind === "mcp") {
        deps.hub.registerMcp(ctx.workspaceId, ctx.sessionToken, (m) =>
          socket.send(JSON.stringify(m)),
        );
        const ack: DaemonToMcpMsg = {
          type: "hello_ack",
          workspace_id: ctx.workspaceId,
        };
        socket.send(JSON.stringify(ack));
        emitAutoStatus(st, deps.hub, ctx.workspaceId, {
          kind: "system",
          phase: "start",
          title: "MCP connected",
        });
      } else {
        const sub = deps.hub.addMiniappSubscriber(ctx.workspaceId, (m) =>
          socket.send(JSON.stringify(m)),
        );
        ctx.close = sub.close;
      }
    },

    async message(socket: ServerWebSocket<WsCtx>, data: string | Buffer) {
      const ctx = socket.data;

      if (ctx.kind === "mini") {
        try {
          const msg = JSON.parse(String(data)) as { type?: string; agent?: string };
          if (msg.type === "subscribe_tools" && typeof msg.agent === "string") {
            const token = deps.hub.subscribeTools(ctx.workspaceId, msg.agent, (m) =>
              socket.send(JSON.stringify(m)),
            );
            ctx.toolSubTokens ??= new Set<number>();
            ctx.toolSubTokens.add(token);
          } else if (msg.type === "unsubscribe_tools" && typeof msg.agent === "string") {
            if (ctx.toolSubTokens) {
              for (const t of Array.from(ctx.toolSubTokens)) {
                deps.hub.unsubscribeTools(t);
                ctx.toolSubTokens.delete(t);
              }
            }
          }
        } catch {
          // ignore malformed frames
        }
        return;
      }

      ws.touchSeen(ctx.workspaceId);
      const msg = JSON.parse(String(data)) as McpToDaemonMsg;
      if (msg.type === "status") {
        const record = st.insert(ctx.workspaceId, msg.payload);
        deps.hub.broadcastStatus(ctx.workspaceId, record);
        recordStatusAsToolEvent(teRepo, ctx.workspaceId, msg.payload);
        return;
      }
      if (
        msg.type === "reply" ||
        msg.type === "edit_message" ||
        msg.type === "react" ||
        msg.type === "download_attachment" ||
        msg.type === "screenshot" ||
        msg.type === "list_monitors"
      ) {
        const correlationId = randomUUID();
        const startedAt = Date.now();
        emitAutoStatus(st, deps.hub, ctx.workspaceId, {
          kind: "tool",
          phase: "start",
          title: msg.type,
          detail: summariseToolArgs(msg),
          correlation_id: correlationId,
        });
        try {
          await deps.onToolCall(ctx.workspaceId, msg);
          emitAutoStatus(st, deps.hub, ctx.workspaceId, {
            kind: "tool",
            phase: "done",
            title: msg.type,
            correlation_id: correlationId,
            detail: `${Date.now() - startedAt}ms`,
          });
        } catch (e) {
          emitAutoStatus(st, deps.hub, ctx.workspaceId, {
            kind: "tool",
            phase: "error",
            title: msg.type,
            correlation_id: correlationId,
            detail: String(e instanceof Error ? e.message : e),
          });
          throw e;
        }
      }
    },

    close(socket: ServerWebSocket<WsCtx>) {
      const ctx = socket.data;
      if (ctx.kind === "mcp") {
        deps.hub.unregisterMcp(ctx.workspaceId, ctx.sessionToken);
        ws.markOffline(ctx.workspaceId);
        emitAutoStatus(st, deps.hub, ctx.workspaceId, {
          kind: "system",
          phase: "done",
          title: "MCP disconnected",
        });
      } else {
        if (ctx.toolSubTokens) {
          for (const t of ctx.toolSubTokens) deps.hub.unsubscribeTools(t);
        }
        ctx.close?.();
      }
    },
  };
}
