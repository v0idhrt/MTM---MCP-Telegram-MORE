import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApiClient } from "./api";

describe("ApiClient chat extensions", () => {
  let api: ApiClient;
  beforeEach(() => {
    api = new ApiClient("http://t");
    api.setToken("x");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (req) => {
      const url = typeof req === "string" ? req : (req instanceof URL ? req.toString() : (req as Request).url);
      if (url.endsWith("/api/workspaces/w1/messages?limit=10")) {
        return new Response(JSON.stringify({ messages: [], tool_events: [], next_cursor: null }), { status: 200 });
      }
      if (url.endsWith("/api/workspaces/w1/send")) {
        return new Response(JSON.stringify({ id: 7, ts: 1 }), { status: 200 });
      }
      return new Response("nope", { status: 404 });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("messagesPage returns paged data", async () => {
    const r = await api.messagesPage("w1", null, 10);
    expect(r.next_cursor).toBeNull();
  });

  it("sendMessage POSTs json", async () => {
    const r = await api.sendMessage("w1", { text: "hi" });
    expect(r.id).toBe(7);
  });
});
