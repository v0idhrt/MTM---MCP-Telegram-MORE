import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ToolEvent, DaemonToMiniMsg } from "@mcp-tg/shared";
import { useAgentTools } from "./useAgentTools";

function makeEvent(overrides: Partial<ToolEvent> = {}): ToolEvent {
  return {
    id: 1, workspace_id: "ws", correlation_id: null,
    agent: "aaa", parent_agent: null, agent_label: null,
    tool_name: "Bash", args_summary: null, phase: "start",
    duration_ms: null, detail: null, is_important: true, created_at: 0,
    ...overrides,
  };
}

function fakeApi(initial: ToolEvent[]) {
  return {
    getToolEvents: async () => ({ events: initial, next_cursor: null }),
  } as any;
}

function fakeLive() {
  let subbed: string | null = null;
  const listeners = new Set<(m: DaemonToMiniMsg) => void>();
  return {
    subscribeTools: (a: string) => { subbed = a; },
    unsubscribeTools: () => { subbed = null; },
    onMessage: (cb: (m: DaemonToMiniMsg) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emit: (m: DaemonToMiniMsg) => listeners.forEach((l) => l(m)),
    get subbed() { return subbed; },
  };
}

describe("useAgentTools", () => {
  it("loads initial events via API and subscribes to agent", async () => {
    const api = fakeApi([makeEvent({ id: 1 })]);
    const live = fakeLive();
    const { result } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    expect(live.subbed).toBe("aaa");
  });

  it("appends live tool_events for this agent, ignores others", async () => {
    const api = fakeApi([]);
    const live = fakeLive();
    const { result } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
    await waitFor(() => expect(result.current.events.length).toBe(0));

    act(() => live.emit({ type: "tool_event", workspace_id: "ws", event: makeEvent({ id: 2, agent: "aaa" }) }));
    act(() => live.emit({ type: "tool_event", workspace_id: "ws", event: makeEvent({ id: 3, agent: "bbb" }) }));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    expect(result.current.events[0]!.id).toBe(2);
  });

  it("unsubscribes on unmount", async () => {
    const api = fakeApi([]);
    const live = fakeLive();
    const { unmount } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
    await waitFor(() => expect(live.subbed).toBe("aaa"));
    unmount();
    expect(live.subbed).toBe(null);
  });
});
