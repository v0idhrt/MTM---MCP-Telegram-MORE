import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { MessagesRepo } from "../src/db/messages";
import { WorkspacesRepo } from "../src/db/workspaces";
import { WsHub } from "../src/ws/hub";
import { ChatDispatcher } from "../src/chat/dispatcher";

describe("ChatDispatcher", () => {
  let db: Database;
  let messages: MessagesRepo;
  let hub: WsHub;
  let disp: ChatDispatcher;
  beforeEach(() => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    messages = new MessagesRepo(db);
    hub = new WsHub();
    disp = new ChatDispatcher({ messages, hub });
  });

  it("inbound from miniapp inserts row + broadcasts", () => {
    const got: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    const r = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp",
      correlationId: "abc",
    });
    expect(r.id).toBeGreaterThan(0);
    expect(got.length).toBe(1);
  });

  it("idempotent on duplicate correlation_id", () => {
    const a = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp", correlationId: "x",
    });
    const b = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp", correlationId: "x",
    });
    expect(b.id).toBe(a.id);
  });

  it("recordOutbound broadcasts message.appended outbound", () => {
    const got: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    disp.recordOutbound({
      workspaceId: "w1", chatId: "c1", tgMessageId: 42, text: "ok", agent: "main",
    });
    expect(got.length).toBe(1);
  });
});
