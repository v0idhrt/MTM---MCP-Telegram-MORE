import { describe, expect, it, test } from "bun:test";
import type { ChatMessage, DaemonToMcpMsg, DaemonToMiniMsg, StatusEventRecord } from "@mcp-tg/shared";
import { WsHub } from "../src/ws/hub";

function makeEvent(workspaceId: string, id: number, title: string): StatusEventRecord {
  return {
    id,
    workspace_id: workspaceId,
    phase: "start",
    title,
    agent: "main",
    created_at: id,
  };
}

test("broadcast to miniapp subscribers of a workspace", () => {
  const hub = new WsHub();
  const got: DaemonToMiniMsg[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (msg) => got.push(msg));
  hub.broadcastStatus("ws-1", makeEvent("ws-1", 1, "x"));
  hub.broadcastStatus("ws-2", makeEvent("ws-2", 2, "y"));
  expect(got.length).toBe(1);
  expect((got[0] as { workspace_id: string }).workspace_id).toBe("ws-1");
  sub.close();
  hub.broadcastStatus("ws-1", makeEvent("ws-1", 3, "z"));
  expect(got.length).toBe(1);
});

test("sendInboundToMcp targets workspace mcp socket", () => {
  const hub = new WsHub();
  const got: DaemonToMcpMsg[] = [];
  hub.registerMcp("ws-1", "tok-1", (msg) => got.push(msg));
  const ok = hub.sendInboundToMcp("ws-1", {
    chat_id: "c",
    message_id: 1,
    user_id: 1,
    text: "hi",
    ts: 10,
  });
  expect(ok).toBe(true);
  expect(got[0]!.type).toBe("inbound");
});

test("sendInboundToMcp returns false when no mcp", () => {
  const hub = new WsHub();
  const ok = hub.sendInboundToMcp("ws-x", {
    chat_id: "c",
    message_id: 1,
    user_id: 1,
    text: "hi",
    ts: 10,
  });
  expect(ok).toBe(false);
});

test("new mcp registration evicts old one for same workspace", () => {
  const hub = new WsHub();
  const evicted: string[] = [];
  hub.registerMcp("ws-1", "old", (m) => {
    if (m.type === "shutdown") evicted.push("old");
  });
  hub.registerMcp("ws-1", "new", () => {});
  expect(evicted).toEqual(["old"]);
});

describe("WsHub.broadcastChatEvent", () => {
  it("delivers message.appended to subscribers of workspace only", () => {
    const hub = new WsHub();
    const got: unknown[] = [];
    const other: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    hub.addMiniappSubscriber("w2", (m) => other.push(m));
    const msg: ChatMessage = {
      id: 1, workspace_id: "w1", direction: "outbound",
      text: "hi", agent: "main", ts: 1, source: "agent",
      correlation_id: null, attachments: [],
    };
    hub.broadcastChatEvent("w1", {
      type: "message.appended", workspace_id: "w1", kind: "message", message: msg,
    });
    expect(got.length).toBe(1);
    expect(other.length).toBe(0);
  });
});

test("broadcastTasks forwards tasks_update to miniapp subscribers", () => {
  const hub = new WsHub();
  const received: unknown[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (m) => received.push(m));
  hub.broadcastTasks("ws-1", {
    workspace_id: "ws-1",
    tasks: [{ id: "a", subject: "s", status: "pending" }],
    updated_at: 1_700_000_000_000,
  });
  sub.close();
  expect(received.length).toBe(1);
  const msg = received[0] as { type: string; workspace_id: string; snapshot: { tasks: unknown[] } };
  expect(msg.type).toBe("tasks_update");
  expect(msg.workspace_id).toBe("ws-1");
  expect(msg.snapshot.tasks.length).toBe(1);
});
