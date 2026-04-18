import type { TunnelProvider } from "./provider";
import { CloudflaredTunnel } from "./cloudflared";
import { ManualTunnel } from "./manual";
import { NoneTunnel } from "./none";
import { TunaTunnel } from "./tuna";

export function makeTunnel(cfg: {
  provider: string;
  manual_url?: string;
}): TunnelProvider {
  switch (cfg.provider) {
    case "cloudflared":
      return new CloudflaredTunnel();
    case "tuna":
      return new TunaTunnel();
    case "manual":
      if (!cfg.manual_url) throw new Error("manual_url required for manual tunnel");
      return new ManualTunnel(cfg.manual_url);
    case "none":
      return new NoneTunnel();
    default:
      throw new Error(`unknown tunnel provider: ${cfg.provider}`);
  }
}
