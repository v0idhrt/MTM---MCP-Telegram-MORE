import { describe, it, expect } from "bun:test";
import { WsHub } from "../src/ws/hub";

describe("WsHub.broadcastApproval", () => {
  it("broadcasts to all subscribers when workspace null", () => {
    const hub = new WsHub();
    const a: unknown[] = [], b: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => a.push(m));
    hub.addMiniappSubscriber("w2", (m) => b.push(m));
    hub.broadcastApproval(null, {
      type: "approval.pending",
      workspace_id: null,
      approval: { id: "x", workspace_id: null, tool_name: "Bash", params_preview: "ls", version: 1, created_at: 1 },
    });
    expect(a.length).toBe(1);
    expect(b.length).toBe(1);
  });
});
