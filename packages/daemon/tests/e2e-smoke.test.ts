import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { DaemonToMcpMsg, DaemonToMiniMsg } from "@mcp-tg/shared";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ConfigRepo } from "../src/db/config";
import { WsHub } from "../src/ws/hub";
import { InboundRouter } from "../src/bot/router";
import { PairingService } from "../src/pairing";
import { StatusEventsRepo } from "../src/db/status-events";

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
