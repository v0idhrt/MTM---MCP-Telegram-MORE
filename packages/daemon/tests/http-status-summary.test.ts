import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { ApprovalsRepo } from "../src/db/approvals";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { MessagesRepo } from "../src/db/messages";
import { JwtService } from "../src/auth/jwt";
import { PairingService } from "../src/pairing";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { WsHub } from "../src/ws/hub";
import { UploadsService } from "../src/uploads";
import { TasksRepo } from "../src/db/tasks";
import { buildHttpApp } from "../src/http/server";

async function setup(opts: { lastSeenOffsetMs?: number } = {}) {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  allow.add({ userId: 1, role: "owner" });
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  cfg.set("default_workspace", "ws-1");
  cfg.set("tunnel_provider", "tuna");
  cfg.set("tunnel_url", "https://x.tuna.am");
  if (opts.lastSeenOffsetMs != null) {
    db.run("UPDATE workspaces SET last_seen_at = ? WHERE id = ?", [
      Date.now() - opts.lastSeenOffsetMs,
      "ws-1",
    ]);
  }
  const ar = new ApprovalsRepo(db);
  ar.create({ id: "a1", tool_name: "Bash", tool_input_json: "x", session_id: null, created_at: Date.now() });
  ar.create({ id: "a2", tool_name: "Bash", tool_input_json: "x", session_id: null, created_at: Date.now() });
  ar.resolve("a2", "allow");
  const st = new StatusEventsRepo(db);
  st.insert("ws-1", { phase: "start", title: "reply", tags: ["kind:tool"] });
  st.insert("ws-1", { phase: "done", title: "reply", tags: ["kind:tool"] });
  st.insert("ws-1", { phase: "start", title: "react", tags: ["kind:tool"] });
  st.insert("ws-1", { phase: "start", title: "old", tags: ["kind:tool"] });
  db.run(
    "UPDATE status_events SET created_at = ? WHERE title = 'old'",
    [Date.now() - 25 * 3600_000],
  );
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const token = await jwt.sign({ user_id: 1, role: "owner" });
  const hub = new WsHub();
  const app = buildHttpApp({
    db,
    jwt,
    botToken: "1:tok",
    miniappDir: "/tmp",
    pairing: new PairingService(allow, cfg),
    allow,
    cfg,
    adminToken: "test-admin",
    dispatcher: new ChatDispatcher({ messages: new MessagesRepo(db), hub }),
    sendToWorkspace: async () => true,
    uploads: new UploadsService({ db, dir: "/tmp/up-test", maxBytes: 1024 }),
    tunnelState: { url: "https://x.tuna.am", startedAt: 1_700_000_000_000 },
    tasks: new TasksRepo(db),
    hub,
    hookToken: null,
  });
  return { app, token };
}

test("summary: counts, tunnel, online flag based on last_seen", async () => {
  const { app, token } = await setup({ lastSeenOffsetMs: 10_000 });
  const res = await app.request("/api/workspaces/ws-1/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as Record<string, unknown>;
  expect(j.approvals_pending).toBe(1);
  expect(j.mcp_online).toBe(true);
  expect(j.tunnel_url).toBe("https://x.tuna.am");
  expect(j.tunnel_provider).toBe("tuna");
  expect(j.tunnel_started_at).toBe(1_700_000_000_000);
  expect(j.tools_24h).toBe(3);
  expect(typeof j.last_event_at).toBe("number");
});

test("summary: mcp_online false when last_seen older than 60s", async () => {
  const { app, token } = await setup({ lastSeenOffsetMs: 120_000 });
  const res = await app.request("/api/workspaces/ws-1/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  const j = (await res.json()) as Record<string, unknown>;
  expect(j.mcp_online).toBe(false);
});

test("summary: 404 for unknown workspace", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/nope/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(404);
});

test("summary: 401 without token", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/status/summary");
  expect(res.status).toBe(401);
});
