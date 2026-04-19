import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { WsHub } from "../src/ws/hub";
import { JwtService } from "../src/auth/jwt";
import { wsHandlers, type WsCtx } from "../src/ws/routes";

function fakeSocket(ctx: WsCtx): ServerWebSocket<WsCtx> {
  return {
    data: ctx,
    send: () => 1,
  } as unknown as ServerWebSocket<WsCtx>;
}

test("incoming tool call emits kind:tool start + done rows with shared correlation", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {};
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-a", sessionToken: "t" };
  await h.message(
    fakeSocket(ctx),
    JSON.stringify({
      type: "reply",
      payload: { chat_id: "1", text: "hi" },
      request_id: "r1",
    }),
  );
  const repo = new StatusEventsRepo(db);
  const events = repo.listRecent("ws-a", 10);
  expect(events.length).toBe(2);
  const phases = events.map((e) => e.phase).sort();
  expect(phases).toEqual(["done", "start"]);
  expect(events[0]!.kind).toBe("tool");
  expect(events[1]!.kind).toBe("tool");
  expect(events[0]!.correlation_id).toBe(events[1]!.correlation_id);
  const titles = events.map((e) => e.title);
  expect(titles).toContain("reply");
});

test("tool call rejection emits start + error", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-b",
    name: "b",
    projectPath: "/b",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {
    throw new Error("boom");
  };
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-b", sessionToken: "t" };
  // We expect the handler to rethrow; swallow it locally so the test can inspect DB state.
  try {
    await h.message(
      fakeSocket(ctx),
      JSON.stringify({
        type: "screenshot",
        payload: {},
        request_id: "r2",
      }),
    );
  } catch {
    // swallow — handler is expected to rethrow so callers upstream observe the failure.
  }
  const events = new StatusEventsRepo(db).listRecent("ws-b", 10);
  const phases = events.map((e) => e.phase).sort();
  expect(phases).toEqual(["error", "start"]);
  const errEv = events.find((e) => e.phase === "error")!;
  expect(errEv.detail).toContain("boom");
});

test("MCP open and close emit kind:system events", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-c",
    name: "c",
    projectPath: "/c",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {};
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-c", sessionToken: "t" };
  const sock = fakeSocket(ctx);
  h.open(sock);
  h.close(sock);
  const events = new StatusEventsRepo(db).listRecent("ws-c", 10);
  const systemEvents = events.filter((e) => e.kind === "system");
  expect(systemEvents.length).toBe(2);
  const titles = systemEvents.map((e) => e.title).sort();
  expect(titles).toEqual(["MCP connected", "MCP disconnected"]);
});
