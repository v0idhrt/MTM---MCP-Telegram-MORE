import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { JwtService } from "../src/auth/jwt";
import { ConfigRepo } from "../src/db/config";
import { PairingService } from "../src/pairing";
import { buildHttpApp } from "../src/http/server";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { MessagesRepo } from "../src/db/messages";
import { WsHub } from "../src/ws/hub";
import { UploadsService } from "../src/uploads";
import { TasksRepo } from "../src/db/tasks";

const TOKEN = "1:testtoken";

function signed(params: Record<string, string>): string {
  const sorted = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = sorted.map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...params, hash }).toString();
}

test("POST /api/auth returns JWT for allowlisted user", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  allow.add({ userId: 42, username: "foo", role: "owner" });
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const cfg = new ConfigRepo(db);
  const pairing = new PairingService(allow, cfg);
  const hub = new WsHub();
  const app = buildHttpApp({
    db,
    jwt,
    botToken: TOKEN,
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

  const initData = signed({
    user: JSON.stringify({ id: 42, username: "foo" }),
    auth_date: String(Math.floor(Date.now() / 1000)),
  });
  const res = await app.request("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ init_data: initData }),
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as { token: string; user: { id: number } };
  expect(j.user.id).toBe(42);
  expect(typeof j.token).toBe("string");
});

test("POST /api/auth 403 for non-allowlisted user", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  const pairing = new PairingService(allow, cfg);
  const hub = new WsHub();
  const app = buildHttpApp({
    db,
    jwt,
    botToken: TOKEN,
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

  const initData = signed({
    user: JSON.stringify({ id: 99 }),
    auth_date: String(Math.floor(Date.now() / 1000)),
  });
  const res = await app.request("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ init_data: initData }),
  });
  expect(res.status).toBe(403);
});
