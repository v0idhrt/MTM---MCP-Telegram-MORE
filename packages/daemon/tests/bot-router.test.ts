import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { WorkspacesRepo } from "../src/db/workspaces";
import { PairingService } from "../src/pairing";
import { InboundRouter } from "../src/bot/router";
import { WsHub } from "../src/ws/hub";
import type { DaemonToMcpMsg } from "@mcp-tg/shared";

let db: Database;
let router: InboundRouter;
let hub: WsHub;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  const ws = new WorkspacesRepo(db);
  hub = new WsHub();
  router = new InboundRouter({
    db,
    allow,
    cfg,
    ws,
    hub,
    pairing: new PairingService(allow, cfg),
  });
});

test("unknown user in 'pairing' policy gets pairing code", async () => {
  const r = await router.handle({
    user: { id: 77, username: "x" },
    chat_id: "77",
    text: "hi",
    message_id: 1,
    ts: 0,
  });
  expect(r.type).toBe("pairing_code");
  if (r.type === "pairing_code") expect(r.code).toMatch(/^[A-Z0-9]{6}$/);
});

test("allowlisted user with /ws <slug> sets default_workspace", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  const r = await router.handle({
    user: { id: 1 },
    chat_id: "1",
    text: "/ws ws-a",
    message_id: 1,
    ts: 0,
  });
  expect(r.type).toBe("ws_set");
  expect(new ConfigRepo(db).get("default_workspace")).toBe("ws-a");
});

test("allowlisted user inbound routes to default workspace via hub", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  new ConfigRepo(db).set("default_workspace", "ws-a");
  const got: DaemonToMcpMsg[] = [];
  hub.registerMcp("ws-a", "t", (m) => got.push(m));

  const r = await router.handle({
    user: { id: 1 },
    chat_id: "1",
    text: "fix bug",
    message_id: 42,
    ts: 123,
  });
  expect(r.type).toBe("routed");
  const first = got[0]!;
  expect(first.type).toBe("inbound");
  if (first.type === "inbound") expect(first.payload.text).toBe("fix bug");
});

test("allowlisted user with no default workspace → warning", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  const r = await router.handle({
    user: { id: 1 },
    chat_id: "1",
    text: "x",
    message_id: 1,
    ts: 0,
  });
  expect(r.type).toBe("no_workspace");
});

test("non-allowlisted after first pairing done → silent drop in 'allowlist' policy", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new ConfigRepo(db).set("policy", "allowlist");
  const r = await router.handle({
    user: { id: 2 },
    chat_id: "2",
    text: "x",
    message_id: 1,
    ts: 0,
  });
  expect(r.type).toBe("blocked");
});
