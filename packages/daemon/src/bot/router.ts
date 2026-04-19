import type { Database } from "bun:sqlite";
import type { InboundMessage } from "@mcp-tg/shared";
import type { AllowlistRepo } from "../db/allowlist";
import type { ConfigRepo } from "../db/config";
import type { WorkspacesRepo } from "../db/workspaces";
import type { PairingService } from "../pairing";
import type { WsHub } from "../ws/hub";

export interface InboundEvent {
  user: { id: number; username?: string };
  chat_id: string;
  text?: string;
  message_id: number;
  ts: number;
  image_path?: string;
  attachment_file_id?: string;
  reply_to?: number;
}

export type RouterResult =
  | { type: "pairing_code"; code: string }
  | { type: "ws_set"; workspace_id: string }
  | { type: "ws_list"; items: { id: string; name: string; online: boolean }[] }
  | { type: "routed"; workspace_id: string }
  | { type: "no_workspace" }
  | { type: "blocked" };

export interface RouterDeps {
  db: Database;
  allow: AllowlistRepo;
  cfg: ConfigRepo;
  ws: WorkspacesRepo;
  hub: WsHub;
  pairing: PairingService;
}

export class InboundRouter {
  constructor(private deps: RouterDeps) {}

  async handle(ev: InboundEvent): Promise<RouterResult> {
    const policy = this.deps.cfg.get("policy") ?? "pairing";
    const isAllowed = this.deps.allow.has(ev.user.id);

    if (!isAllowed) {
      if (policy === "pairing") {
        const code = this.deps.pairing.issueCode({
          userId: ev.user.id,
          username: ev.user.username,
        });
        return { type: "pairing_code", code };
      }
      return { type: "blocked" };
    }

    if (ev.text?.startsWith("/ws ")) {
      const slug = ev.text.slice(4).trim();
      if (!this.deps.ws.getById(slug)) return { type: "no_workspace" };
      this.deps.cfg.set("default_workspace", slug);
      return { type: "ws_set", workspace_id: slug };
    }
    if (ev.text === "/ws") {
      const items = this.deps.ws
        .list(this.deps.cfg.get("default_workspace"))
        .map((w) => ({ id: w.id, name: w.name, online: w.online }));
      return { type: "ws_list", items };
    }

    const defaultId = this.deps.cfg.get("default_workspace");
    if (!defaultId || !this.deps.ws.getById(defaultId)) {
      return { type: "no_workspace" };
    }
    const inbound: InboundMessage = {
      chat_id: ev.chat_id,
      message_id: ev.message_id,
      user_id: ev.user.id,
      username: ev.user.username,
      text: ev.text,
      ts: ev.ts,
      image_path: ev.image_path,
      attachment_file_id: ev.attachment_file_id,
      reply_to: ev.reply_to,
    };
    const delivered = this.deps.hub.sendInboundToMcp(defaultId, inbound);
    return delivered
      ? { type: "routed", workspace_id: defaultId }
      : { type: "no_workspace" };
  }

  async dispatch(workspaceId: string, msg: InboundMessage): Promise<boolean> {
    if (!this.deps.ws.getById(workspaceId)) return false;
    return this.deps.hub.sendInboundToMcp(workspaceId, msg);
  }
}
