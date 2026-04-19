import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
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

async function setup(opts: { hookToken?: string | null } = {}) {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  allow.add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  cfg.set("default_workspace", "ws-1");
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
    tunnelState: { url: null, startedAt: null },
    tasks: new TasksRepo(db),
    hub,
    hookToken: opts.hookToken === undefined ? "hook-sec" : opts.hookToken,
  });
  return { app, token, db, hub };
}

test("GET /api/workspaces/:id/tasks returns null when no snapshot", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/ws-1/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as { snapshot: null | { tasks: unknown[] } };
  expect(j.snapshot).toBeNull();
});

test("POST /api/hook/tasks writes snapshot and broadcasts", async () => {
  const { app, db, hub } = await setup();
  const received: unknown[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (m) => received.push(m));
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: {
      "x-mcp-tg-hook-token": "hook-sec",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      workspace_slug: "ws-1",
      tasks: [{ id: "a", subject: "first", status: "pending" }],
    }),
  });
  sub.close();
  expect(res.status).toBe(200);
  const stored = new TasksRepo(db).getLatest("ws-1")!;
  expect(stored.tasks.length).toBe(1);
  expect(stored.tasks[0]!.subject).toBe("first");
  expect(received.length).toBeGreaterThanOrEqual(1);
  const tasksMsg = received.find((m) => (m as { type: string }).type === "tasks_update");
  expect(tasksMsg).toBeTruthy();
});

test("POST /api/hook/tasks rejects wrong token", async () => {
  const { app } = await setup();
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "x-mcp-tg-hook-token": "wrong", "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "ws-1", tasks: [] }),
  });
  expect(res.status).toBe(401);
});

test("POST /api/hook/tasks 404 for unknown workspace", async () => {
  const { app } = await setup();
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "x-mcp-tg-hook-token": "hook-sec", "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "nope", tasks: [] }),
  });
  expect(res.status).toBe(404);
});

test("GET /api/workspaces/:id/tasks returns 401 without jwt", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/tasks");
  expect(res.status).toBe(401);
});

test("POST /api/hook/tasks is NOT mounted when hookToken is null", async () => {
  const { app } = await setup({ hookToken: null });
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "ws-1", tasks: [] }),
  });
  expect(res.status).toBe(404);
});
