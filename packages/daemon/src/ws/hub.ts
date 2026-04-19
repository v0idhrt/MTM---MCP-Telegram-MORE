import type {
  ChatWsEvent,
  DaemonToMcpMsg,
  DaemonToMiniMsg,
  InboundMessage,
  StatusEventRecord,
  TaskSnapshot,
  WorkspaceSummary,
} from "@mcp-tg/shared";

type McpSend = (m: DaemonToMcpMsg) => void;
type MiniSend = (m: DaemonToMiniMsg) => void;

interface McpEntry {
  token: string;
  send: McpSend;
}

export class WsHub {
  private mcp = new Map<string, McpEntry>();
  private mini = new Map<string, Set<MiniSend>>();
  private onMcpChange?: () => void;

  constructor(opts?: { onMcpChange?: () => void }) {
    this.onMcpChange = opts?.onMcpChange;
  }

  mcpCount(): number {
    return this.mcp.size;
  }

  registerMcp(workspaceId: string, sessionToken: string, send: McpSend): void {
    const existing = this.mcp.get(workspaceId);
    if (existing) existing.send({ type: "shutdown", reason: "evicted by new session" });
    this.mcp.set(workspaceId, { token: sessionToken, send });
    this.onMcpChange?.();
  }

  unregisterMcp(workspaceId: string, sessionToken: string): void {
    const e = this.mcp.get(workspaceId);
    if (e && e.token === sessionToken) {
      this.mcp.delete(workspaceId);
      this.onMcpChange?.();
    }
  }

  sendInboundToMcp(workspaceId: string, inbound: InboundMessage): boolean {
    const e = this.mcp.get(workspaceId);
    if (!e) return false;
    e.send({ type: "inbound", payload: inbound });
    return true;
  }

  sendToolResult(
    workspaceId: string,
    requestId: string,
    ok: boolean,
    payload: unknown,
  ): void {
    const e = this.mcp.get(workspaceId);
    if (!e) return;
    e.send(
      ok
        ? { type: "tool_result", request_id: requestId, ok: true, data: payload }
        : { type: "tool_result", request_id: requestId, ok: false, error: String(payload) },
    );
  }

  addMiniappSubscriber(workspaceId: string, send: MiniSend): { close: () => void } {
    let set = this.mini.get(workspaceId);
    if (!set) {
      set = new Set();
      this.mini.set(workspaceId, set);
    }
    set.add(send);
    return {
      close: () => {
        set?.delete(send);
        if (set && set.size === 0) this.mini.delete(workspaceId);
      },
    };
  }

  broadcastStatus(workspaceId: string, event: StatusEventRecord): void {
    const subs = this.mini.get(workspaceId);
    if (!subs) return;
    const msg: DaemonToMiniMsg = { type: "status_event", workspace_id: workspaceId, event };
    for (const s of subs) s(msg);
  }

  broadcastTasks(workspaceId: string, snapshot: TaskSnapshot): void {
    const subs = this.mini.get(workspaceId);
    if (!subs) return;
    const msg: DaemonToMiniMsg = { type: "tasks_update", workspace_id: workspaceId, snapshot };
    for (const s of subs) s(msg);
  }

  broadcastWorkspaceUpdate(workspace: WorkspaceSummary): void {
    const msg: DaemonToMiniMsg = { type: "workspace_update", workspace };
    for (const set of this.mini.values()) for (const s of set) s(msg);
  }

  broadcastTunnelUrl(url: string): void {
    const msg: DaemonToMiniMsg = { type: "tunnel_url_changed", url };
    for (const set of this.mini.values()) for (const s of set) s(msg);
  }

  broadcastChatEvent(workspaceId: string, event: ChatWsEvent): void {
    const subs = this.mini.get(workspaceId);
    if (!subs) return;
    for (const s of subs) s(event as DaemonToMiniMsg);
  }

  broadcastApproval(workspaceId: string | null, event: ChatWsEvent): void {
    if (workspaceId) {
      this.broadcastChatEvent(workspaceId, event);
      return;
    }
    for (const set of this.mini.values()) for (const s of set) s(event as DaemonToMiniMsg);
  }

  // Stubs — real implementation in Task 9
  broadcastToolEvent(_workspaceId: string, _event: unknown): void {}
  broadcastAgentState(_workspaceId: string, _snapshot: unknown): void {}
}
