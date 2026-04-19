import { resolve } from "node:path";
import type { ServerWebSocket } from "bun";
import { loadEnv } from "./config/env";
import { log } from "./logger";
import { acquireLock, releaseLock } from "./lock";
import { openDb } from "./db/connection";
import { runMigrations } from "./db/migrations";
import { startToolEventsCleanupCron } from "./db/tool-events-cleanup";
import { AllowlistRepo } from "./db/allowlist";
import { ConfigRepo } from "./db/config";
import { WorkspacesRepo } from "./db/workspaces";
import { MessagesRepo } from "./db/messages";
import { TasksRepo } from "./db/tasks";
import { JwtService } from "./auth/jwt";
import { WsHub } from "./ws/hub";
import { wsHandlers, type WsCtx, type ToolCallMsg } from "./ws/routes";
import { buildHttpApp } from "./http/server";
import { loadOrCreateAdminToken } from "./http/admin-token";
import { InboundRouter } from "./bot/router";
import { TgBot } from "./bot/bot";
import { PairingService } from "./pairing";
import { makeTunnel } from "./tunnel/factory";
import { captureScreenshot, listMonitors } from "./screenshot";
import { ToolAllowlistRepo } from "./db/tool-allowlist";
import { ApprovalsRepo } from "./db/approvals";
import { StatusEventsRepo } from "./db/status-events";
import { ApprovalsService } from "./approvals";
import { setMiniAppUrl } from "./bot/miniapp-registration";
import { runRetention } from "./retention";
import { ChatDispatcher } from "./chat/dispatcher";
import { UploadsService } from "./uploads";
import { emitAutoStatus } from "./status-emit";

const env = loadEnv();
const lockPath = `${env.dataDir}/daemon.lock`;
acquireLock(lockPath);

const db = openDb(`${env.dataDir}/data.db`);
runMigrations(db);

const toolEventsCleanup = startToolEventsCleanupCron(db, env.toolEventsTtlDays);

const allow = new AllowlistRepo(db);
const cfg = new ConfigRepo(db);
const workspaces = new WorkspacesRepo(db);
const messages = new MessagesRepo(db);
const pairing = new PairingService(allow, cfg);

const jwt = new JwtService(env.jwtSecret);
const idleTimeoutMs = Number(process.env.MCP_TG_IDLE_TIMEOUT_MS ?? 0);
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const scheduleIdleCheck = (): void => {
  if (idleTimeoutMs <= 0) return;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (hub.mcpCount() > 0) return;
  idleTimer = setTimeout(() => {
    log.info("idle timeout reached, shutting down", { ms: idleTimeoutMs });
    void shutdown("IDLE_TIMEOUT");
  }, idleTimeoutMs);
};
const hub = new WsHub({ onMcpChange: () => scheduleIdleCheck() });
const chatDispatcher = new ChatDispatcher({ messages, hub });
const router = new InboundRouter({
  db,
  allow,
  cfg,
  ws: workspaces,
  hub,
  pairing,
});

const toolAllow = new ToolAllowlistRepo(db);
const approvalsRepo = new ApprovalsRepo(db);
const st = new StatusEventsRepo(db);
const tasksRepo = new TasksRepo(db);

const tunnelState: { url: string | null; startedAt: number | null } = {
  url: cfg.get("tunnel_url") ?? null,
  startedAt: null,
};

const uploads = new UploadsService({
  db,
  dir: `${env.dataDir}/uploads`,
  maxBytes: 50 * 1024 * 1024,
});

const bot = new TgBot({ botToken: env.botToken, router, messages, dispatcher: chatDispatcher, uploads });

const approvals = new ApprovalsService({
  cfg,
  allow: toolAllow,
  approvals: approvalsRepo,
  workspaces,
  api: bot.bot.api,
  approvalChatId: () => {
    const explicit = cfg.get("approval_chat_id");
    if (explicit) return explicit;
    const entries = allow.list();
    const owner = entries.find((e) => e.role === "owner") ?? entries[0];
    return owner ? String(owner.tg_user_id) : null;
  },
  hub,
  statusEvents: st,
});
bot.registerApprovals(approvals, toolAllow);

const miniappDir = resolve(import.meta.dir, "../../miniapp/dist");
const adminToken = loadOrCreateAdminToken(env.dataDir);
const httpApp = buildHttpApp({
  db,
  jwt,
  botToken: env.botToken,
  miniappDir,
  pairing,
  allow,
  cfg,
  adminToken,
  approvals,
  toolAllow,
  miniApprovals: {
    jwt,
    decide: (id, dec) => approvals.decideExternal(id, dec),
    listPending: () => approvals.listPending(),
  },
  dispatcher: chatDispatcher,
  sendToWorkspace: (id, payload) => router.dispatch(id, payload),
  uploads,
  tunnelState,
  tasks: tasksRepo,
  hub,
  hookToken: env.hookToken,
});

const tunnel = makeTunnel({
  provider: cfg.get("tunnel_provider") ?? "cloudflared",
  manual_url: cfg.get("tunnel_manual_url") ?? undefined,
});
await tunnel.start(env.port);
try {
  const url = await Promise.race([
    tunnel.getPublicUrl(),
    sleep(60_000).then(() => null),
  ]);
  if (url) {
    cfg.set("tunnel_url", url);
    await setMiniAppUrl({
      botToken: env.botToken,
      url,
      chatIds: allow.list().map((e) => e.tg_user_id),
    });
    log.info("tunnel started", { url });
    tunnelState.url = url;
    tunnelState.startedAt = Date.now();
    const defaultWsInit = cfg.get("default_workspace");
    if (defaultWsInit) {
      emitAutoStatus(st, hub, defaultWsInit, {
        kind: "system",
        phase: "done",
        title: "Tunnel ready",
        detail: url,
      });
    }
  } else {
    log.warn("tunnel not available yet");
  }
} catch (e) {
  log.warn("tunnel setup failed", { error: String(e) });
}
tunnel.onUrlChange(async (url) => {
  cfg.set("tunnel_url", url);
  try {
    await setMiniAppUrl({
      botToken: env.botToken,
      url,
      chatIds: allow.list().map((e) => e.tg_user_id),
    });
  } catch (e) {
    log.warn("setMiniAppUrl failed", { error: String(e) });
  }
  hub.broadcastTunnelUrl(url);
  tunnelState.url = url;
  tunnelState.startedAt = Date.now();
  const defaultWsChange = cfg.get("default_workspace");
  if (defaultWsChange) {
    emitAutoStatus(st, hub, defaultWsChange, {
      kind: "system",
      phase: "done",
      title: "Tunnel ready",
      detail: url,
    });
  }
});

const onToolCall = async (
  workspaceId: string,
  msg: ToolCallMsg,
): Promise<void> => {
  try {
    if (msg.type === "reply") {
      const result = await bot.reply(msg.payload, workspaceId);
      hub.sendToolResult(workspaceId, msg.request_id, true, result);
    } else if (msg.type === "edit_message") {
      await bot.edit(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, { ok: true });
    } else if (msg.type === "react") {
      await bot.react(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, { ok: true });
    } else if (msg.type === "download_attachment") {
      const r = await bot.download(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, r);
    } else if (msg.type === "screenshot") {
      const r = captureScreenshot(msg.payload.monitor);
      hub.sendToolResult(workspaceId, msg.request_id, true, r);
    } else if (msg.type === "list_monitors") {
      hub.sendToolResult(workspaceId, msg.request_id, true, { monitors: listMonitors() });
    }
  } catch (e) {
    hub.sendToolResult(workspaceId, msg.request_id, false, String(e));
  }
};

const wsH = wsHandlers({ db, hub, jwt, onToolCall });

const server = Bun.serve<WsCtx, never>({
  port: env.port,
  hostname: "127.0.0.1",
  async fetch(req, srv) {
    const u = new URL(req.url);
    if (u.pathname === "/mcp" || u.pathname === "/ws") {
      const up = await wsH.upgrade(req);
      if (!up) return new Response("bad request", { status: 400 });
      if (srv.upgrade(req, { data: up.ctx })) {
        return undefined as unknown as Response;
      }
      return new Response("upgrade failed", { status: 426 });
    }
    return httpApp.fetch(req);
  },
  websocket: {
    open(s: ServerWebSocket<WsCtx>) {
      wsH.open(s);
    },
    async message(s: ServerWebSocket<WsCtx>, data: string | Buffer) {
      await wsH.message(s, data);
    },
    close(s: ServerWebSocket<WsCtx>) {
      wsH.close(s);
    },
  },
});
log.info("daemon listening", { port: env.port });

scheduleIdleCheck();

bot.start().catch((e) => log.error("bot start failed", { error: String(e) }));

const retentionTimer = setInterval(() => {
  const n = runRetention(db);
  if (n > 0) log.info("retention purged", { rows: n });
}, 24 * 3600 * 1000);

const shutdown = async (sig: string): Promise<void> => {
  log.info("shutting down", { signal: sig });
  clearInterval(retentionTimer);
  toolEventsCleanup.stop();
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  try {
    await bot.stop();
  } catch {}
  try {
    await tunnel.stop();
  } catch {}
  try {
    server.stop();
  } catch {}
  try {
    db.close();
  } catch {}
  releaseLock(lockPath);
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
