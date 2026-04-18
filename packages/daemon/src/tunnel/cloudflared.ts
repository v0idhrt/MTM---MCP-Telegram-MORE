import type { TunnelProvider } from "./provider";

export interface CloudflaredChild {
  onStderr(cb: (line: string) => void): void;
  onStdout?(cb: (line: string) => void): void;
  kill(): Promise<void>;
}

export interface CloudflaredDeps {
  spawn?: (args: string[]) => { process: CloudflaredChild };
}

const URL_RE = /(https?:\/\/[A-Za-z0-9.-]+\.trycloudflare\.com)/;

export class CloudflaredTunnel implements TunnelProvider {
  readonly name = "cloudflared";
  private proc?: CloudflaredChild;
  private currentUrl?: string;
  private resolvers: Array<(u: string) => void> = [];
  private listeners: Array<(u: string) => void> = [];

  constructor(private deps: CloudflaredDeps = {}) {}

  async start(port: number): Promise<void> {
    const spawn = this.deps.spawn ?? defaultSpawn;
    const { process } = spawn([
      "tunnel",
      "--url",
      `http://127.0.0.1:${port}`,
      "--no-autoupdate",
    ]);
    this.proc = process;
    const handler = (line: string) => {
      const m = line.match(URL_RE);
      if (!m) return;
      const url = m[1]!;
      if (url === this.currentUrl) return;
      const prev = this.currentUrl;
      this.currentUrl = url;
      if (!prev) {
        for (const r of this.resolvers) r(url);
        this.resolvers = [];
      } else {
        for (const l of this.listeners) l(url);
      }
    };
    process.onStderr(handler);
    process.onStdout?.(handler);
  }

  getPublicUrl(): Promise<string> {
    if (this.currentUrl) return Promise.resolve(this.currentUrl);
    return new Promise((res) => this.resolvers.push(res));
  }

  onUrlChange(cb: (u: string) => void): void {
    this.listeners.push(cb);
  }

  async stop(): Promise<void> {
    await this.proc?.kill();
  }
}

function defaultSpawn(args: string[]): { process: CloudflaredChild } {
  const child = Bun.spawn(["cloudflared", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const process: CloudflaredChild = {
    onStderr(cb) {
      readLines(child.stderr as ReadableStream<Uint8Array>, cb);
    },
    onStdout(cb) {
      readLines(child.stdout as ReadableStream<Uint8Array>, cb);
    },
    async kill() {
      child.kill();
      await child.exited;
    },
  };
  return { process };
}

async function readLines(
  stream: ReadableStream<Uint8Array>,
  cb: (line: string) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.length > 0) cb(line);
    }
  }
}
