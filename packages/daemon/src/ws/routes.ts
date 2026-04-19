import type { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import type {
  DaemonToMcpMsg,
  McpToDaemonMsg,
  StatusEventInput,
} from "@mcp-tg/shared";
import type { JwtService } from "../auth/jwt";
import { WorkspacesRepo } from "../db/workspaces";
import { StatusEventsRepo } from "../db/status-events";
import { ToolEventsRepo } from "../db/tool-events";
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
      } else {
        const sub = deps.hub.addMiniappSubscriber(ctx.workspaceId, (m) =>
          socket.send(JSON.stringify(m)),
        );
        ctx.close = sub.close;
      }
    },

    async message(socket: ServerWebSocket<WsCtx>, data: string | Buffer) {
      const ctx = socket.data;
      if (ctx.kind !== "mcp") return;
      const msg = JSON.parse(String(data)) as McpToDaemonMsg;
      if (msg.type === "status") {
        const record = st.insert(ctx.workspaceId, msg.payload);
        deps.hub.broadcastStatus(ctx.workspaceId, record);
        recordStatusAsToolEvent(teRepo, ctx.workspaceId, msg.payload);
      } else if (
        msg.type === "reply" ||
        msg.type === "edit_message" ||
        msg.type === "react" ||
        msg.type === "download_attachment" ||
        msg.type === "screenshot" ||
        msg.type === "list_monitors"
      ) {
        await deps.onToolCall(ctx.workspaceId, msg);
      }
    },

    close(socket: ServerWebSocket<WsCtx>) {
      const ctx = socket.data;
      if (ctx.kind === "mcp") {
        deps.hub.unregisterMcp(ctx.workspaceId, ctx.sessionToken);
        ws.markOffline(ctx.workspaceId);
      } else {
        ctx.close?.();
      }
    },
  };
}
