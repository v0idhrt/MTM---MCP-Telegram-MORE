export interface TunnelProvider {
  readonly name: string;
  start(localPort: number): Promise<void>;
  getPublicUrl(): Promise<string>;
  onUrlChange(cb: (url: string) => void): void;
  stop(): Promise<void>;
}
