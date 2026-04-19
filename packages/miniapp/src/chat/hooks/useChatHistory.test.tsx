import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChatHistory } from "./useChatHistory";

function makeApi(initial = { messages: [], tool_events: [], next_cursor: null as string | null }) {
  return {
    messagesPage: vi.fn().mockResolvedValue(initial),
  } as unknown as import("../../lib/api").ApiClient;
}

function makeLive() {
  const handlers: ((m: unknown) => void)[] = [];
  return {
    onMessage: (cb: (m: unknown) => void) => {
      handlers.push(cb);
      return () => {
        const i = handlers.indexOf(cb);
        if (i >= 0) handlers.splice(i, 1);
      };
    },
    emit: (m: unknown) => handlers.forEach((h) => h(m)),
  };
}

describe("useChatHistory", () => {
  it("loads initial page and appends WS message.appended", async () => {
    const api = makeApi();
    const live = makeLive();
    const { result } = renderHook(() => useChatHistory({ api, live: live as never, workspaceId: "w1" }));
    await waitFor(() => expect(result.current.items.length).toBe(0));
    act(() => {
      live.emit({
        type: "message.appended",
        workspace_id: "w1",
        kind: "message",
        message: {
          id: 5, workspace_id: "w1", direction: "outbound",
          text: "hi", agent: "main", ts: 1, source: "agent",
          correlation_id: null, attachments: [],
        },
      });
    });
    await waitFor(() => expect(result.current.items.length).toBe(1));
  });

  it("ignores duplicate id", async () => {
    const api = makeApi();
    const live = makeLive();
    const { result } = renderHook(() => useChatHistory({ api, live: live as never, workspaceId: "w1" }));
    const ev = {
      type: "message.appended",
      workspace_id: "w1",
      kind: "message",
      message: {
        id: 5, workspace_id: "w1", direction: "outbound",
        text: "hi", agent: "main", ts: 1, source: "agent",
        correlation_id: null, attachments: [],
      },
    };
    act(() => { live.emit(ev); live.emit(ev); });
    await waitFor(() => expect(result.current.items.length).toBe(1));
  });
});
