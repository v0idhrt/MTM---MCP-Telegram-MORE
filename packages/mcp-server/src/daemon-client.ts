import type {
  DaemonToMcpMsg,
  DownloadRequest,
  EditMessageRequest,
  InboundMessage,
  ListMonitorsRequest,
  McpHelloPayload,
  McpToDaemonMsg,
  ReactRequest,
  ReplyRequest,
  ScreenshotRequest,
  StatusEventInput,
} from "@mcp-tg/shared";
import { makeBackoff, type Backoff } from "./util/backoff";

export interface DaemonClientOpts {
  url: string;
  hello: McpHelloPayload;
  onInbound: (inbound: InboundMessage) => void;
  onShutdown?: (reason: string) => void;
  autoSpawn?: () => boolean;
}

type ToolPayload = {
  reply: ReplyRequest;
  edit_message: EditMessageRequest;
  react: ReactRequest;
  download_attachment: DownloadRequest;
  screenshot: ScreenshotRequest;
  list_monitors: ListMonitorsRequest;
};

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export class DaemonClient {
  private ws?: WebSocket;
  private pending = new Map<string, Pending>();
  private queue: McpToDaemonMsg[] = [];
  private backoff: Backoff = makeBackoff({ baseMs: 1000, capMs: 30_000 });
  private stopped = false;
  private spawnAttempted = false;
  private everConnected = false;

  constructor(private opts: DaemonClientOpts) {}

  connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;

    ws.onopen = () => {
      this.backoff.reset();
      this.everConnected = true;
      this.send({ type: "hello", payload: this.opts.hello });
      const q = this.queue.splice(0);
      for (const m of q) this.send(m);
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as DaemonToMcpMsg;
      if (msg.type === "inbound") {
        this.opts.onInbound(msg.payload);
      } else if (msg.type === "tool_result") {
        const p = this.pending.get(msg.request_id);
        if (!p) return;
        this.pending.delete(msg.request_id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
      } else if (msg.type === "shutdown") {
        this.opts.onShutdown?.(msg.reason);
        this.stop();
      }
    };

    ws.onclose = () => {
      if (this.stopped) return;
      if (!this.everConnected && !this.spawnAttempted && this.opts.autoSpawn) {
        this.spawnAttempted = true;
        try {
          this.opts.autoSpawn();
        } catch {}
      }
      setTimeout(() => this.connect(), this.backoff.next());
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {}
    };
  }

  async call<K extends keyof ToolPayload, T = unknown>(
    type: K,
    payload: ToolPayload[K],
  ): Promise<T> {
    const request_id = crypto.randomUUID();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(request_id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      const msg =
        type === "reply"
          ? ({
              type: "reply",
              payload: payload as ReplyRequest,
              request_id,
            } satisfies McpToDaemonMsg)
          : type === "edit_message"
            ? ({
                type: "edit_message",
                payload: payload as EditMessageRequest,
                request_id,
              } satisfies McpToDaemonMsg)
            : type === "react"
              ? ({
                  type: "react",
                  payload: payload as ReactRequest,
                  request_id,
                } satisfies McpToDaemonMsg)
              : type === "download_attachment"
                ? ({
                    type: "download_attachment",
                    payload: payload as DownloadRequest,
                    request_id,
                  } satisfies McpToDaemonMsg)
                : type === "screenshot"
                  ? ({
                      type: "screenshot",
                      payload: payload as ScreenshotRequest,
                      request_id,
                    } satisfies McpToDaemonMsg)
                  : ({
                      type: "list_monitors",
                      payload: payload as ListMonitorsRequest,
                      request_id,
                    } satisfies McpToDaemonMsg);
      this.send(msg);
    });
  }

  sendStatus(payload: StatusEventInput): void {
    this.send({ type: "status", payload });
  }

  private send(msg: McpToDaemonMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.queue.push(msg);
    }
  }

  stop(): void {
    this.stopped = true;
    try {
      this.ws?.close();
    } catch {}
  }
}
