import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { Hono } from "hono";
import type { DaemonToMcpMsg, DaemonToMiniMsg } from "@mcp-tg/shared";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ConfigRepo } from "../src/db/config";
import { MessagesRepo } from "../src/db/messages";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WsHub } from "../src/ws/hub";
import { InboundRouter } from "../src/bot/router";
import { PairingService } from "../src/pairing";
import { StatusEventsRepo } from "../src/db/status-events";
import { JwtService } from "../src/auth/jwt";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { chatRoutes } from "../src/http/routes-chat";
import { wsHandlers, type WsCtx } from "../src/ws/routes";
import { toolEventsRoutes } from "../src/http/routes-tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";

test("E2E: inbound → router → hub → mcp receives", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  allow.add({ userId: 1, role: "owner" });
  const cfg = new ConfigRepo(db);
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  cfg.set("default_workspace", "ws-a");

  const hub = new WsHub();
  const router = new InboundRouter({
    db,
    allow,
    cfg,
    ws,
    hub,
    pairing: new PairingService(allow, cfg),
  });

  const received: DaemonToMcpMsg[] = [];
  hub.registerMcp("ws-a", "t", (m) => received.push(m));

  const r = await router.handle({
    user: { id: 1 },
    chat_id: "1",
    text: "hello",
    message_id: 9,
    ts: 0,
  });
  expect(r.type).toBe("routed");
  const last = received.at(-1)!;
  expect(last.type).toBe("inbound");
  if (last.type === "inbound") expect(last.payload.text).toBe("hello");
});

test("E2E: status event propagates from hub to miniapp subscriber", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  hub.addMiniappSubscriber("ws-a", (m) => received.push(m));
  const st = new StatusEventsRepo(db);
  const rec = st.insert("ws-a", { phase: "start", title: "hello" });
  hub.broadcastStatus("ws-a", rec);
  const first = received[0]!;
  expect(first.type).toBe("status_event");
  if (first.type === "status_event") expect(first.event.title).toBe("hello");
});

test("E2E: miniapp /send round-trip — WS receives message.appended", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({
    id: "wsm",
    name: "wsm",
    projectPath: "/wsm",
    sessionToken: "t",
  });

  const jwt = new JwtService("e2e-secret");
  const token = await jwt.sign({ user_id: 1, role: "user" });

  const messages = new MessagesRepo(db);
  const toolEvents = new ToolEventsRepo(db);
  const hub = new WsHub();
  const dispatcher = new ChatDispatcher({ messages, hub });

  const httpApp = new Hono().route("/api", chatRoutes({
    db, jwt, messages, toolEvents, dispatcher,
    sendToWorkspace: async () => true,
    uploads: { pathOf: () => null } as never,
  }));

  const wsH = wsHandlers({ db, hub, jwt, onToolCall: async () => {} });

  const server = Bun.serve<WsCtx, never>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv) {
      const u = new URL(req.url);
      if (u.pathname === "/ws") {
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
      open(s: ServerWebSocket<WsCtx>) { wsH.open(s); },
      async message(s: ServerWebSocket<WsCtx>, data: string | Buffer) { await wsH.message(s, data); },
      close(s: ServerWebSocket<WsCtx>) { wsH.close(s); },
    },
  });

  try {
    const port = server.port;
    const wsUrl = `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}&workspace=wsm`;
    const received: DaemonToMiniMsg[] = [];

    const opened = new Promise<WebSocket>((resolve, reject) => {
      const sock = new WebSocket(wsUrl);
      sock.onopen = () => resolve(sock);
      sock.onerror = (e) => reject(e);
      sock.onmessage = (ev) => {
        received.push(JSON.parse(String(ev.data)) as DaemonToMiniMsg);
      };
    });
    const sock = await opened;

    const got = new Promise<DaemonToMiniMsg>((resolve, reject) => {
      const tm = setTimeout(() => reject(new Error("timeout")), 1000);
      const tick = () => {
        const found = received.find((m) => (m as { type?: string }).type === "message.appended");
        if (found) {
          clearTimeout(tm);
          resolve(found);
        } else {
          setTimeout(tick, 10);
        }
      };
      tick();
    });

    const res = await fetch(`http://127.0.0.1:${port}/api/workspaces/wsm/send`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: "hi", correlation_id: "e2e-1" }),
    });
    expect(res.status).toBe(200);

    const ev = await got;
    expect(ev.type).toBe("message.appended");
    if (ev.type === "message.appended" && ev.kind === "message") {
      expect(ev.message.text).toBe("hi");
      expect(ev.message.workspace_id).toBe("wsm");
    }

    sock.close();
  } finally {
    server.stop(true);
    db.close();
  }
});

test("sub-agent lifecycle: PreToolUse(Task) → child tool calls → SubagentStop updates agent_state", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route("/api", toolEventsRoutes({
    db, jwt, hub, hookToken: "secret",
    tools: new ToolEventsRepo(db),
    sessions: new AgentSessionsRepo(db),
    statusEvents: new StatusEventsRepo(db),
  }));

  const received: DaemonToMiniMsg[] = [];
  hub.addMiniappSubscriber("ws", (m) => received.push(m));

  async function hook(body: Record<string, unknown>) {
    return app.request("/api/hook/tool-events", {
      method: "POST",
      headers: { "content-type": "application/json", "x-mcp-tg-hook-token": "secret" },
      body: JSON.stringify(body),
    });
  }

  // main issues Task
  await hook({
    event: "PreToolUse", workspace_slug: "ws", session_id: "main",
    tool_name: "Task", tool_use_id: "t1",
    tool_input: { subagent_type: "debugger", description: "find bug" },
  });
  // child PreToolUse
  await hook({
    event: "PreToolUse", workspace_slug: "ws", session_id: "child",
    parent_session_id: "main", agent_label: "debugger",
    tool_name: "Bash", tool_use_id: "c1", tool_input: { command: "pytest" },
  });
  // child PostToolUse
  await hook({
    event: "PostToolUse", workspace_slug: "ws", session_id: "child",
    parent_session_id: "main", agent_label: "debugger",
    tool_name: "Bash", tool_use_id: "c1",
    tool_input: { command: "pytest" }, tool_response: { output: "pass" },
    duration_ms: 1200,
  });
  // SubagentStop
  await hook({
    event: "SubagentStop", workspace_slug: "ws", session_id: "child",
    stop_reason: "success", total_tool_calls: 1,
  });

  // Final agent_state should NOT contain the child session (it finished)
  const states = received.filter((m) => m.type === "agent_state");
  expect(states.length).toBeGreaterThan(0);
  const last = states[states.length - 1] as any;
  expect(last.snapshot.active_sessions.some((s: any) => s.agent === "child")).toBe(false);

  // DB-level: child session is finished.
  const childSession = new AgentSessionsRepo(db).getBySessionId("ws", "child");
  expect(childSession?.finished_at).toBeGreaterThan(0);
  expect(childSession?.stop_reason).toBe("success");

  // tool_events count: main/Task start + child/Bash start + child/Bash done = 3
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events.length).toBe(3);
});
