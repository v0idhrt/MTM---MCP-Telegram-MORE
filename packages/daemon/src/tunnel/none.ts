import type { TunnelProvider } from "./provider";

export class NoneTunnel implements TunnelProvider {
  readonly name = "none";
  async start(_port: number): Promise<void> {}
  async getPublicUrl(): Promise<string> {
    throw new Error("tunnel disabled");
  }
  onUrlChange(): void {}
  async stop(): Promise<void> {}
}
