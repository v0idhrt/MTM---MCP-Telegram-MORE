import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { TaskSnapshot } from "@mcp-tg/shared";
import { useTasks } from "./useTasks";

function makeSnap(over: Partial<TaskSnapshot> = {}): TaskSnapshot {
  return {
    workspace_id: "ws-1",
    tasks: [{ id: "a", subject: "hello", status: "pending" }],
    updated_at: 1_000,
    ...over,
  };
}

function fakeApi(initial: TaskSnapshot | null) {
  return {
    getTasks: async () => initial,
  } as any;
}

function fakeLive() {
  const listeners: Array<(m: any) => void> = [];
  return {
    onMessage: (fn: (m: any) => void) => {
      listeners.push(fn);
      return () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    push: (m: any) => listeners.forEach((fn) => fn(m)),
  } as any;
}

describe("useTasks", () => {
  it("loads initial snapshot and replaces on WS message", async () => {
    const api = fakeApi(makeSnap());
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() =>
      expect(result.current.snapshot?.tasks[0]!.subject).toBe("hello"),
    );
    act(() => {
      live.push({
        type: "tasks_update",
        workspace_id: "ws-1",
        snapshot: makeSnap({
          tasks: [{ id: "b", subject: "updated", status: "in_progress" }],
          updated_at: 2_000,
        }),
      });
    });
    expect(result.current.snapshot?.tasks[0]!.subject).toBe("updated");
    expect(result.current.snapshot?.updated_at).toBe(2_000);
  });

  it("ignores tasks_update for other workspace", async () => {
    const api = fakeApi(makeSnap());
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() => expect(result.current.snapshot).not.toBeNull());
    act(() => {
      live.push({
        type: "tasks_update",
        workspace_id: "other",
        snapshot: makeSnap({ workspace_id: "other" }),
      });
    });
    expect(result.current.snapshot?.workspace_id).toBe("ws-1");
  });

  it("returns null snapshot when server has none", async () => {
    const api = fakeApi(null);
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.snapshot).toBeNull();
  });
});
