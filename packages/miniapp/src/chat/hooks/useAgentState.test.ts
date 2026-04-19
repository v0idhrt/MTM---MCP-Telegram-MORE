import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { AgentSession, DaemonToMiniMsg, AgentStateSnapshot } from "@mcp-tg/shared";
import { useAgentState } from "./useAgentState";

function fakeApi(sessions: AgentSession[]) {
  return { getAgentSessions: async () => sessions } as any;
}

function fakeLive() {
  const listeners = new Set<(m: DaemonToMiniMsg) => void>();
  return {
    onMessage: (cb: (m: DaemonToMiniMsg) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emit: (m: DaemonToMiniMsg) => listeners.forEach((l) => l(m)),
  };
}

describe("useAgentState", () => {
  it("initial snapshot from API, then WS replaces", async () => {
    const api = fakeApi([{
      id: 1, workspace_id: "ws", session_id: "s", agent: "aaa",
      parent_agent: "main", agent_label: "debugger",
      started_at: 0, finished_at: null, stop_reason: null, total_tool_calls: 0,
    }]);
    const live = fakeLive();
    const { result } = renderHook(() => useAgentState(api, live as any, "ws"));
    await waitFor(() => expect(result.current.snapshot?.active_sessions.length).toBe(1));

    const newSnap: AgentStateSnapshot = {
      workspace_id: "ws",
      active_sessions: [],
    };
    act(() => live.emit({ type: "agent_state", snapshot: newSnap }));
    await waitFor(() => expect(result.current.snapshot?.active_sessions.length).toBe(0));
  });

  it("null workspaceId → no fetch, no snapshot", async () => {
    const api = fakeApi([]);
    const live = fakeLive();
    const { result } = renderHook(() => useAgentState(api, live as any, null));
    expect(result.current.snapshot).toBeNull();
  });
});
