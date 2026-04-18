import type { TunnelProvider } from "./provider";

export class ManualTunnel implements TunnelProvider {
  readonly name = "manual";
  constructor(private url: string) {}
  async start(_port: number): Promise<void> {}
  async getPublicUrl(): Promise<string> {
    return this.url;
  }
  onUrlChange(): void {}
  async stop(): Promise<void> {}
}
