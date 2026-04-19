import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChatSend } from "./useChatSend";

function api(send: { resolve?: { id: number; ts: number }; reject?: Error }) {
  return {
    sendMessage: vi.fn().mockImplementation(async () => {
      if (send.reject) throw send.reject;
      return send.resolve;
    }),
    uploadFile: vi.fn(),
  } as never;
}

describe("useChatSend", () => {
  it("calls applyOptimistic then replaceOptimistic on success", async () => {
    const apply = vi.fn();
    const replace = vi.fn();
    const remove = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        api: api({ resolve: { id: 99, ts: 7 } }),
        workspaceId: "w1",
        applyOptimistic: apply,
        replaceOptimistic: replace,
        removeOptimistic: remove,
      }),
    );
    await act(async () => { await result.current.send("hello", []); });
    expect(apply).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(remove).not.toHaveBeenCalled();
  });

  it("calls applyOptimistic then keeps it as failed (no remove) on error", async () => {
    const apply = vi.fn();
    const replace = vi.fn();
    const remove = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        api: api({ reject: new Error("boom") }),
        workspaceId: "w1",
        applyOptimistic: apply,
        replaceOptimistic: replace,
        removeOptimistic: remove,
      }),
    );
    await act(async () => { await result.current.send("hello", []); });
    expect(apply).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.failed.length).toBe(1);
  });
});
