import type { DaemonToMiniMsg } from "@mcp-tg/shared";

export class LiveClient {
  private ws?: WebSocket;
  private listeners = new Set<(m: DaemonToMiniMsg) => void>();

  constructor(private base: string) {}

  connect(token: string, workspaceId: string): void {
    const url =
      this.base.replace(/^http/, "ws") +
      `/ws?token=${encodeURIComponent(token)}&workspace=${encodeURIComponent(workspaceId)}`;
    this.ws = new WebSocket(url);
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as DaemonToMiniMsg;
      for (const l of this.listeners) l(msg);
    };
    this.ws.onclose = () =>
      setTimeout(() => this.connect(token, workspaceId), 2000);
  }

  onMessage(cb: (m: DaemonToMiniMsg) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  subscribeTools(agent: string): void {
    this.ws?.send(JSON.stringify({ type: "subscribe_tools", agent }));
  }

  unsubscribeTools(agent: string): void {
    this.ws?.send(JSON.stringify({ type: "unsubscribe_tools", agent }));
  }

  close(): void {
    this.ws?.close();
  }
}
