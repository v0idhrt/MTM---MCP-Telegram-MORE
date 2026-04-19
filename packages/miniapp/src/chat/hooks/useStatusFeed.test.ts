import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { StatusEventRecord } from "@mcp-tg/shared";
import { useStatusFeed } from "./useStatusFeed";

function makeEvent(over: Partial<StatusEventRecord>): StatusEventRecord {
  return {
    id: 1,
    workspace_id: "ws-1",
    agent: "main",
    phase: "start",
    title: "t",
    created_at: Date.now(),
    ...over,
  };
}

function fakeApi() {
  const seed: StatusEventRecord[] = [makeEvent({ id: 1, title: "a" })];
  return {
    status: async (id: string) => ({ workspace: { id } as any, events: seed }),
  } as any;
}

function fakeLive() {
  const listeners: Array<(m: any) => void> = [];
  const live = {
    onMessage: (fn: (m: any) => void) => {
      listeners.push(fn);
      return () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    push: (m: any) => listeners.forEach((fn) => fn(m)),
  } as any;
  return live;
}

describe("useStatusFeed", () => {
  it("loads initial events and prepends WS events", async () => {
    const api = fakeApi();
    const live = fakeLive();
    const { result } = renderHook(() => useStatusFeed(api, live, "ws-1"));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      live.push({
        type: "status_event",
        workspace_id: "ws-1",
        event: makeEvent({ id: 2, title: "b" }),
      });
    });
    expect(result.current.events[0]!.title).toBe("b");
    expect(result.current.events[1]!.title).toBe("a");
  });

  it("ignores events for a different workspace", async () => {
    const api = fakeApi();
    const live = fakeLive();
    const { result } = renderHook(() => useStatusFeed(api, live, "ws-1"));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      live.push({
        type: "status_event",
        workspace_id: "other",
        event: makeEvent({ id: 99, title: "no" }),
      });
    });
    expect(result.current.events.map((e: StatusEventRecord) => e.title)).toEqual([
      "a",
    ]);
  });

  it("caps length at 200", async () => {
    const api = fakeApi();
    const live = fakeLive();
    const { result } = renderHook(() => useStatusFeed(api, live, "ws-1"));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      for (let i = 2; i <= 220; i++) {
        live.push({
          type: "status_event",
          workspace_id: "ws-1",
          event: makeEvent({ id: i, title: `t${i}` }),
        });
      }
    });
    expect(result.current.events.length).toBe(200);
  });
});
