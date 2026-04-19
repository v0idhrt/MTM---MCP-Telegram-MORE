import { expect, test } from "bun:test";
import { WsHub } from "../src/ws/hub";
import type { DaemonToMiniMsg } from "@mcp-tg/shared";
import type { ToolEvent, AgentStateSnapshot } from "@mcp-tg/shared";

function makeEvent(overrides: Partial<ToolEvent> = {}): ToolEvent {
  return {
    id: 1, workspace_id: "ws", correlation_id: null,
    agent: "aaa", parent_agent: "main", agent_label: null,
    tool_name: "Bash", args_summary: "ls", phase: "start",
    duration_ms: null, detail: null, is_important: true, created_at: 0,
    ...overrides,
  };
}

test("broadcastToolEvent only reaches subscribers of that agent", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  const sub = hub.addMiniappSubscriber("ws", (m) => received.push(m));
  hub.subscribeTools("ws", "aaa", (m) => received.push(m));

  hub.broadcastToolEvent("ws", makeEvent({ agent: "aaa" }));
  hub.broadcastToolEvent("ws", makeEvent({ id: 2, agent: "bbb" }));

  const toolMsgs = received.filter((m) => m.type === "tool_event");
  expect(toolMsgs.length).toBe(1);
  expect((toolMsgs[0] as any).event.agent).toBe("aaa");

  sub.close();
});

test("unsubscribeTools stops delivery", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  const token = hub.subscribeTools("ws", "aaa", (m) => received.push(m));
  hub.broadcastToolEvent("ws", makeEvent({ agent: "aaa" }));
  expect(received.length).toBe(1);

  hub.unsubscribeTools(token);
  hub.broadcastToolEvent("ws", makeEvent({ id: 2, agent: "aaa" }));
  expect(received.length).toBe(1);
});

test("broadcastAgentState reaches all miniapp subscribers unconditionally", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  hub.addMiniappSubscriber("ws", (m) => received.push(m));

  const snapshot: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [{
      agent: "aaa", agent_label: "debugger", parent_agent: "main",
      started_at: 0, current_tool: null,
    }],
  };
  hub.broadcastAgentState("ws", snapshot);

  const msgs = received.filter((m) => m.type === "agent_state");
  expect(msgs.length).toBe(1);
});
