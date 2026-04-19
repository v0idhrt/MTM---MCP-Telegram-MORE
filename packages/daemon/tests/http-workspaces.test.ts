import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { JwtService } from "../src/auth/jwt";
import { PairingService } from "../src/pairing";
import { buildHttpApp } from "../src/http/server";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { MessagesRepo } from "../src/db/messages";
import { WsHub } from "../src/ws/hub";
import { UploadsService } from "../src/uploads";
import { TasksRepo } from "../src/db/tasks";

async function setup() {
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
  new StatusEventsRepo(db).insert("ws-1", {
    agent: "tester",
    phase: "start",
    title: "hello",
  });
  cfg.set("default_workspace", "ws-1");
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const token = await jwt.sign({ user_id: 1, role: "owner" });
  const pairing = new PairingService(allow, cfg);
  const hub = new WsHub();
  const app = buildHttpApp({
    db,
    jwt,
    botToken: "1:tok",
    miniappDir: "/tmp",
    pairing,
    allow,
    cfg,
    adminToken: "test-admin",
    dispatcher: new ChatDispatcher({ messages: new MessagesRepo(db), hub }),
    sendToWorkspace: async () => true,
    uploads: new UploadsService({ db, dir: "/tmp/up-test", maxBytes: 1024 }),
    tunnelState: { url: null, startedAt: null },
    tasks: new TasksRepo(db),
    hub,
    hookToken: null,
  });
  return { app, token };
}

test("GET /api/workspaces returns list with is_default flag", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const list = (await res.json()) as Array<{ id: string; is_default: boolean }>;
  expect(list[0]!.id).toBe("ws-1");
  expect(list[0]!.is_default).toBe(true);
});

test("GET /api/workspaces/:id/status returns events", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/ws-1/status", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    workspace: { id: string };
    events: Array<{ title: string }>;
  };
  expect(body.workspace.id).toBe("ws-1");
  expect(body.events.length).toBe(1);
  expect(body.events[0]!.title).toBe("hello");
});

test("unauthenticated 401", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces");
  expect(res.status).toBe(401);
});
