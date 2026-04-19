import { randomUUID } from "node:crypto";
import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import type { ApprovalsRepo } from "./db/approvals";
import type { ConfigRepo } from "./db/config";
import type { Decision, ToolAllowlistRepo } from "./db/tool-allowlist";
import type { WorkspacesRepo } from "./db/workspaces";
import type { StatusEventsRepo } from "./db/status-events";
import type { WsHub } from "./ws/hub";
import type { ApprovalPrompt } from "@mcp-tg/shared";
import { emitAutoStatus } from "./status-emit";

export interface ApprovalRequest {
  tool_name: string;
  tool_input: unknown;
  session_id?: string;
  cwd?: string;
  timeout_ms?: number;
}

export interface ApprovalResponse {
  decision: Decision | "timeout" | "passthrough";
  via: "allowlist" | "telegram" | "timeout" | "passthrough" | "yolo";
  reason?: string;
}

interface PendingState {
  resolve: (d: Decision | "timeout") => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const COMPACT_PREVIEW_LEN = 300;
const MAX_FULL_PREVIEW_LEN = 3500; // Telegram message cap is 4096, leave room for wrappers

export interface ApprovalsDeps {
  cfg: ConfigRepo;
  allow: ToolAllowlistRepo;
  approvals: ApprovalsRepo;
  workspaces: WorkspacesRepo;
  api: Api;
  approvalChatId: () => string | null;
  hub: WsHub;
  statusEvents?: StatusEventsRepo;
}

export class ApprovalsService {
  private pending = new Map<string, PendingState>();

  constructor(private deps: ApprovalsDeps) {}

  private emitApproval(
    id: string,
    phase: "start" | "done" | "error",
    title: string,
    detail?: string,
  ): void {
    if (!this.deps.statusEvents) return;
    const wsId = this.deps.cfg.get("default_workspace");
    if (!wsId) return;
    emitAutoStatus(this.deps.statusEvents, this.deps.hub, wsId, {
      kind: "approval",
      phase,
      title,
      detail,
      correlation_id: id,
    });
  }

  enabled(): boolean {
    return this.deps.cfg.get("tg_approvals_enabled") === "true";
  }

  setEnabled(on: boolean): void {
    this.deps.cfg.set("tg_approvals_enabled", on ? "true" : "false");
  }

  yolo(): boolean {
    return this.deps.cfg.get("yolo_mode") === "true";
  }

  setYolo(on: boolean): void {
    this.deps.cfg.set("yolo_mode", on ? "true" : "false");
  }

  previewMode(): "compact" | "full" {
    return this.deps.cfg.get("approval_preview_mode") === "full" ? "full" : "compact";
  }

  setPreviewMode(mode: "compact" | "full"): void {
    this.deps.cfg.set("approval_preview_mode", mode);
  }

  async request(req: ApprovalRequest): Promise<ApprovalResponse> {
    if (this.yolo()) return { decision: "allow", via: "yolo" };
    const inputJson = safeJson(req.tool_input);
    const pre = this.deps.allow.match(req.tool_name, inputJson);
    if (pre) return { decision: pre, via: "allowlist" };
    if (!this.enabled()) {
      return { decision: "passthrough", via: "passthrough", reason: "tg approvals disabled" };
    }
    const scope = this.resolveScope(req.cwd);
    if (!scope.isDefault) {
      return {
        decision: "passthrough",
        via: "passthrough",
        reason: `project ${scope.label} is not default_workspace`,
      };
    }
    const chatId = this.deps.approvalChatId();
    if (!chatId) {
      return { decision: "passthrough", via: "passthrough", reason: "no approval chat configured" };
    }

    const id = randomUUID();
    this.deps.approvals.create({
      id,
      tool_name: req.tool_name,
      tool_input_json: inputJson,
      session_id: req.session_id ?? null,
      created_at: Date.now(),
    });
    this.emitApproval(id, "start", req.tool_name, req.cwd ?? undefined);

    const mode = this.previewMode();
    const inputStr = typeof req.tool_input === "string" ? req.tool_input : safeJson(req.tool_input);
    const view = mode === "full" || inputStr.length <= COMPACT_PREVIEW_LEN ? "full" : "compact";
    const preview = formatPreview(req.tool_name, inputStr, req.cwd, scope.label, view === "full");
    const kb = buildDecisionKeyboard(id, inputStr.length > COMPACT_PREVIEW_LEN ? view : null);

    const promptVersion = 1;
    const promptCreatedAt = Date.now();
    this.deps.hub.broadcastApproval(null, {
      type: "approval.pending",
      workspace_id: null,
      approval: {
        id,
        workspace_id: null,
        tool_name: req.tool_name,
        params_preview: inputStr.slice(0, COMPACT_PREVIEW_LEN),
        version: promptVersion,
        created_at: promptCreatedAt,
      } satisfies ApprovalPrompt,
    });

    let msg;
    try {
      msg = await this.deps.api.sendMessage(Number(chatId), preview, {
        reply_markup: kb,
        parse_mode: "Markdown",
      });
    } catch {
      msg = await this.deps.api.sendMessage(Number(chatId), preview, { reply_markup: kb });
    }
    this.deps.approvals.setMessage(id, chatId, msg.message_id);

    const timeout = req.timeout_ms ?? DEFAULT_TIMEOUT_MS;
    const decision = await new Promise<Decision | "timeout">((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.deps.approvals.resolve(id, "timeout");
        resolve("timeout");
      }, timeout);
      this.pending.set(id, { resolve, timer });
    });

    if (decision === "timeout") {
      await this.editFinal(chatId, msg.message_id, preview, "⏱ Timeout — denied");
      this.deps.hub.broadcastApproval(null, {
        type: "approval.resolved",
        workspace_id: null,
        id,
        decision: "timeout",
        via: "timeout",
      });
      this.emitApproval(id, "error", "timeout");
      return { decision: "timeout", via: "timeout" };
    }
    await this.editFinal(
      chatId,
      msg.message_id,
      preview,
      decision === "allow" ? "✅ Allowed" : "❌ Denied",
    );
    this.emitApproval(
      id,
      decision === "allow" ? "done" : "error",
      decision === "allow" ? "approved" : "denied",
    );
    return { decision, via: "telegram" };
  }

  async handleCallback(data: string, answer: (text: string) => Promise<void>): Promise<void> {
    const toggleM = data.match(/^ap:([^:]+):(show_full|show_short)$/);
    if (toggleM) {
      const id = toggleM[1]!;
      const to = toggleM[2] === "show_full" ? "full" : "compact";
      await this.togglePreview(id, to, answer);
      return;
    }
    const m = data.match(/^ap:([^:]+):(allow_once|allow_always|deny_once|deny_always)$/);
    if (!m) return;
    const [, id, action] = m as unknown as [string, string, string];
    const pend = this.pending.get(id);
    if (!pend) {
      await answer("уже завершено");
      return;
    }

    let decision: Decision;
    if (action === "allow_once" || action === "allow_always") decision = "allow";
    else decision = "deny";

    if (action === "allow_always" || action === "deny_always") {
      const row = this.deps.approvals.get(id);
      if (row) {
        this.deps.allow.add(row.tool_name, null, decision);
      }
    }

    clearTimeout(pend.timer);
    this.pending.delete(id);
    this.deps.approvals.resolve(id, decision);
    pend.resolve(decision);
    this.deps.hub.broadcastApproval(null, {
      type: "approval.resolved",
      workspace_id: null,
      id,
      decision,
      via: "telegram",
    });
    await answer(decision === "allow" ? "Allowed" : "Denied");
  }

  decideExternal(id: string, decision: "allow" | "deny"): boolean {
    const pend = this.pending.get(id);
    if (!pend) return false;
    clearTimeout(pend.timer);
    this.pending.delete(id);
    this.deps.approvals.resolve(id, decision);
    pend.resolve(decision);
    this.deps.hub.broadcastApproval(null, {
      type: "approval.resolved",
      workspace_id: null,
      id,
      decision,
      via: "miniapp",
    });
    return true;
  }

  listPending(): { id: string; tool_name: string }[] {
    return Array.from(this.pending.keys()).map((id) => {
      const row = this.deps.approvals.get(id);
      return { id, tool_name: row?.tool_name ?? "?" };
    });
  }

  private async togglePreview(
    id: string,
    to: "full" | "compact",
    answer: (text: string) => Promise<void>,
  ): Promise<void> {
    const row = this.deps.approvals.get(id);
    if (!row || !row.tg_chat_id || !row.tg_message_id) {
      await answer("не найдено");
      return;
    }
    const parsedInput = safeParse(row.tool_input_json);
    const inputStr =
      typeof parsedInput === "string" ? parsedInput : safeJson(parsedInput);
    const scope = this.resolveScope(undefined);
    const text = formatPreview(row.tool_name, inputStr, undefined, scope.label, to === "full");
    const kb = buildDecisionKeyboard(id, to);
    try {
      await this.deps.api.editMessageText(
        Number(row.tg_chat_id),
        row.tg_message_id,
        text,
        { parse_mode: "Markdown", reply_markup: kb },
      );
      await answer(to === "full" ? "развёрнуто" : "свёрнуто");
    } catch {
      await answer("не получилось");
    }
  }

  private resolveScope(cwd?: string): { slug: string | null; label: string; isDefault: boolean } {
    const defaultSlug = this.deps.cfg.get("default_workspace") ?? null;
    if (!cwd) {
      return { slug: null, label: "unknown", isDefault: false };
    }
    const all = this.deps.workspaces.list();
    let best: { slug: string; name: string; len: number } | null = null;
    for (const ws of all) {
      if (cwd === ws.project_path || cwd.startsWith(ws.project_path + "/")) {
        const len = ws.project_path.length;
        if (!best || len > best.len) {
          best = { slug: ws.id, name: ws.name, len };
        }
      }
    }
    if (!best) {
      return { slug: null, label: cwd, isDefault: false };
    }
    return { slug: best.slug, label: best.name, isDefault: best.slug === defaultSlug };
  }

  private async editFinal(
    chatId: string,
    messageId: number,
    preview: string,
    suffix: string,
  ): Promise<void> {
    try {
      await this.deps.api.editMessageText(
        Number(chatId),
        messageId,
        `${preview}\n\n${suffix}`,
        { parse_mode: "Markdown" },
      );
    } catch {
      /* ignore */
    }
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

function buildDecisionKeyboard(
  id: string,
  view: "full" | "compact" | null,
): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("✅ Once", `ap:${id}:allow_once`)
    .text("✅ Always", `ap:${id}:allow_always`)
    .row()
    .text("❌ Deny", `ap:${id}:deny_once`)
    .text("❌ Deny always", `ap:${id}:deny_always`);
  if (view === "compact") kb.row().text("📄 Full", `ap:${id}:show_full`);
  else if (view === "full") kb.row().text("📄 Short", `ap:${id}:show_short`);
  return kb;
}

function formatPreview(
  tool: string,
  inputStr: string,
  cwd?: string,
  project?: string,
  full: boolean = false,
): string {
  const cap = full ? MAX_FULL_PREVIEW_LEN : COMPACT_PREVIEW_LEN;
  const trimmed =
    inputStr.length > cap
      ? `${inputStr.slice(0, cap)}… (${inputStr.length - cap} chars trimmed)`
      : inputStr;
  const esc = trimmed.replace(/`/g, "\\`");
  const projectLine = project ? `\nproject: *${project}*` : "";
  const cwdLine = cwd ? `\ncwd: \`${cwd.replace(/`/g, "\\`")}\`` : "";
  return `🔐 *Permission request*${projectLine}\ntool: \`${tool}\`${cwdLine}\n\`\`\`\n${esc}\n\`\`\``;
}
