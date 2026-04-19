import { Bot, type Context, InlineKeyboard, InputFile } from "grammy";
import type { ApprovalsService } from "../approvals";
import type { ToolAllowlistRepo } from "../db/tool-allowlist";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  DownloadRequest,
  DownloadResult,
  EditMessageRequest,
  ReactRequest,
  ReplyRequest,
  ReplyResult,
} from "@mcp-tg/shared";
import type { MessagesRepo } from "../db/messages";
import type { InboundRouter } from "./router";
import { TypingManager } from "./typing";
import type { ChatDispatcher } from "../chat/dispatcher";
import type { UploadsService } from "../uploads";
import type { ChatAttachment } from "@mcp-tg/shared";

const INBOX = `${process.env.HOME}/.mcp-tg/inbox`;
const MAX_TEXT = 4000;

export interface TgBotDeps {
  botToken: string;
  router: InboundRouter;
  messages: MessagesRepo;
  dispatcher: ChatDispatcher;
  uploads: UploadsService;
}

export class TgBot {
  readonly bot: Bot;
  private typing: TypingManager;
  private approvals?: ApprovalsService;
  private toolAllow?: ToolAllowlistRepo;

  constructor(private deps: TgBotDeps) {
    this.bot = new Bot(deps.botToken);
    this.typing = new TypingManager(this.bot.api);
    this.registerHandlers();
  }

  registerApprovals(svc: ApprovalsService, toolAllow?: ToolAllowlistRepo): void {
    this.approvals = svc;
    this.toolAllow = toolAllow;
    this.bot.on("callback_query:data", async (ctx) => {
      const data = ctx.callbackQuery.data;
      if (data.startsWith("ap:")) {
        await this.approvals?.handleCallback(data, async (text) => {
          try {
            await ctx.answerCallbackQuery({ text });
          } catch {
            /* ignore */
          }
        });
      } else if (data.startsWith("al_rm:")) {
        const id = Number(data.slice("al_rm:".length));
        if (this.toolAllow && Number.isFinite(id)) {
          this.toolAllow.remove(id);
        }
        try {
          await ctx.answerCallbackQuery({ text: "removed" });
        } catch {
          /* ignore */
        }
        try {
          await ctx.editMessageText("✅ Удалено. Обнови списком /allowlist.");
        } catch {
          /* ignore */
        }
      }
    });
  }

  private registerHandlers(): void {
    this.bot.on("message", async (ctx) => {
      const msg = ctx.message;
      if (!msg.from) return;
      const user = { id: msg.from.id, username: msg.from.username };

      if (msg.text && (msg.text === "/allowlist" || msg.text.startsWith("/allowlist "))) {
        await this.handleAllowlistCommand(ctx);
        return;
      }
      if (msg.text && (msg.text === "/approvals" || msg.text.startsWith("/approvals "))) {
        await this.handleApprovalsCommand(ctx, msg.text);
        return;
      }
      if (msg.text && (msg.text === "/allow" || msg.text.startsWith("/allow "))) {
        await this.handleAllowDenyCommand(ctx, msg.text, "allow");
        return;
      }
      if (msg.text && (msg.text === "/deny" || msg.text.startsWith("/deny "))) {
        await this.handleAllowDenyCommand(ctx, msg.text, "deny");
        return;
      }
      if (msg.text && (msg.text === "/yolo" || msg.text.startsWith("/yolo "))) {
        await this.handleYoloCommand(ctx, msg.text);
        return;
      }

      let imagePath: string | undefined;
      let attachmentFileId: string | undefined;

      if (msg.photo && msg.photo.length > 0) {
        const best = msg.photo[msg.photo.length - 1]!;
        const file = await ctx.api.getFile(best.file_id);
        if (file.file_path) {
          const localPath = `${INBOX}/${msg.from.id}-${msg.message_id}.jpg`;
          mkdirSync(dirname(localPath), { recursive: true });
          const data = await fetch(
            `https://api.telegram.org/file/bot${this.deps.botToken}/${file.file_path}`,
          );
          await writeFile(localPath, new Uint8Array(await data.arrayBuffer()));
          imagePath = localPath;
        }
      } else if (msg.document) {
        attachmentFileId = msg.document.file_id;
      }

      const r = await this.deps.router.handle({
        user,
        chat_id: String(msg.chat.id),
        text: msg.text,
        message_id: msg.message_id,
        ts: msg.date,
        image_path: imagePath,
        attachment_file_id: attachmentFileId,
        reply_to: msg.reply_to_message?.message_id,
      });

      if (r.type === "routed") {
        let filesJson: string | undefined;
        if (imagePath) {
          try {
            const meta = this.deps.uploads.registerExistingFile({
              path: imagePath, origin: "tg", workspaceId: r.workspace_id,
            });
            const att: ChatAttachment = { file_id: meta.file_id, size: meta.size };
            if (meta.mime) att.mime = meta.mime;
            if (meta.name) att.name = meta.name;
            filesJson = JSON.stringify([att]);
          } catch { /* skip */ }
        }
        this.deps.dispatcher.recordInbound({
          workspaceId: r.workspace_id,
          chatId: String(msg.chat.id),
          text: msg.text,
          filesJson,
          tgMessageId: msg.message_id,
          source: "tg",
          replyToTgId: msg.reply_to_message?.message_id,
        });
        this.typing.start(String(msg.chat.id));
      } else if (r.type === "pairing_code") {
        await ctx.reply(
          `Привет! Чтобы получить доступ, выполни в Claude Code: /mcp-telegram:access pair ${r.code}`,
        );
      } else if (r.type === "ws_set") {
        await ctx.reply(`Активный workspace: ${r.workspace_id}`);
      } else if (r.type === "ws_list") {
        const lines = r.items
          .map((i) => `${i.online ? "🟢" : "⚪"} \`${i.id}\` — ${i.name}`)
          .join("\n");
        await ctx.reply(`Воркспейсы:\n${lines || "нет"}`, {
          parse_mode: "Markdown",
        });
      } else if (r.type === "no_workspace") {
        await ctx.reply(
          "Нет активной Claude-сессии или выбранного воркспейса. Запусти `claude --dangerously-load-development-channels plugin:mcp-telegram@…` или выбери /ws в MiniApp.",
        );
      }
    });
  }

  private async handleAllowlistCommand(ctx: Context): Promise<void> {
    if (!this.toolAllow) {
      await ctx.reply("tool allowlist недоступен");
      return;
    }
    const entries = this.toolAllow.list();
    if (entries.length === 0) {
      await ctx.reply("Список пуст. Решения из TG-подтверждений с «always» попадают сюда.");
      return;
    }
    const kb = new InlineKeyboard();
    const lines = entries.map((e, i) => {
      kb.text(
        `🗑 ${e.decision} ${e.tool_pattern}${e.input_pattern ? "*" : ""}`,
        `al_rm:${e.id}`,
      );
      if ((i + 1) % 2 === 0) kb.row();
      const inputHint = e.input_pattern ? ` | contains: \`${e.input_pattern}\`` : "";
      return `${e.decision === "allow" ? "✅" : "❌"} \`${e.tool_pattern}\`${inputHint}`;
    });
    await ctx.reply(`*Tool allowlist*\n\n${lines.join("\n")}`, {
      parse_mode: "Markdown",
      reply_markup: kb,
    });
  }

  private async handleAllowDenyCommand(
    ctx: Context,
    text: string,
    decision: "allow" | "deny",
  ): Promise<void> {
    if (!this.toolAllow) {
      await ctx.reply("tool allowlist недоступен");
      return;
    }
    const body = text.slice(decision === "allow" ? "/allow".length : "/deny".length).trim();
    if (!body) {
      await ctx.reply(
        `Использование:\n\`/${decision} <tool>\` — напр. \`/${decision} Bash\`\n\`/${decision} <tool> <substring>\` — матч по подстроке в JSON аргументов, напр. \`/${decision} Bash git status\``,
        { parse_mode: "Markdown" },
      );
      return;
    }
    const sp = body.indexOf(" ");
    const tool = sp === -1 ? body : body.slice(0, sp);
    const pattern = sp === -1 ? null : body.slice(sp + 1).trim() || null;
    this.toolAllow.add(tool, pattern, decision);
    const patLine = pattern ? ` | contains: \`${pattern}\`` : "";
    await ctx.reply(
      `${decision === "allow" ? "✅" : "❌"} Добавил: \`${tool}\`${patLine} → *${decision}*`,
      { parse_mode: "Markdown" },
    );
  }

  private async handleYoloCommand(ctx: Context, text: string): Promise<void> {
    if (!this.approvals) {
      await ctx.reply("approvals недоступны");
      return;
    }
    const arg = text.slice("/yolo".length).trim();
    if (arg === "on") {
      this.approvals.setYolo(true);
      await ctx.reply(
        "🤠 YOLO: *ON*. Все тулы разрешены автоматически.\n_Подумай дважды._",
        { parse_mode: "Markdown" },
      );
      return;
    }
    if (arg === "off") {
      this.approvals.setYolo(false);
      await ctx.reply("✋ YOLO: *OFF*. Approvals работают нормально.", {
        parse_mode: "Markdown",
      });
      return;
    }
    const state = this.approvals.yolo() ? "ON" : "OFF";
    await ctx.reply(
      `YOLO: *${state}*\n\n\`/yolo on\` — разрешить всё\n\`/yolo off\` — вернуть approvals`,
      { parse_mode: "Markdown" },
    );
  }

  private async handleApprovalsCommand(ctx: Context, text: string): Promise<void> {
    if (!this.approvals) {
      await ctx.reply("approvals недоступны");
      return;
    }
    const arg = text.slice("/approvals".length).trim();
    if (arg === "on") {
      this.approvals.setEnabled(true);
      await ctx.reply("✅ Approvals через TG: ON");
      return;
    }
    if (arg === "off") {
      this.approvals.setEnabled(false);
      await ctx.reply("❌ Approvals через TG: OFF");
      return;
    }
    if (arg === "preview full") {
      this.approvals.setPreviewMode("full");
      await ctx.reply("📄 Preview: *full* (всегда показывать полный ввод)", {
        parse_mode: "Markdown",
      });
      return;
    }
    if (arg === "preview compact") {
      this.approvals.setPreviewMode("compact");
      await ctx.reply("📄 Preview: *compact* (обрезать длинный ввод, кнопка «Full»)", {
        parse_mode: "Markdown",
      });
      return;
    }
    const state = this.approvals.enabled() ? "ON" : "OFF";
    const preview = this.approvals.previewMode();
    await ctx.reply(
      `Approvals через TG: *${state}*\nPreview: *${preview}*\n\nКоманды:\n\`/approvals on\` — включить\n\`/approvals off\` — выключить\n\`/approvals preview full\` — всегда полный ввод\n\`/approvals preview compact\` — кнопка «Full» для длинных\n\`/allowlist\` — список правил\n\`/allow <tool> [substr]\`, \`/deny <tool> [substr]\` — правила вручную`,
      { parse_mode: "Markdown" },
    );
  }

  async reply(req: ReplyRequest, workspaceId?: string): Promise<ReplyResult> {
    this.typing.stop(req.chat_id);
    const ids: number[] = [];
    if (req.chat_id !== "miniapp") {
      const chatId = Number(req.chat_id);
      const chunks = chunk(req.text, MAX_TEXT);
      for (const part of chunks) {
        const msg = await this.bot.api.sendMessage(
          chatId,
          part,
          req.reply_to
            ? { reply_parameters: { message_id: req.reply_to } }
            : undefined,
        );
        ids.push(msg.message_id);
      }
      for (const f of req.files ?? []) {
        const ext = f.split(".").pop()?.toLowerCase();
        const isImg = ["jpg", "jpeg", "png", "gif", "webp"].includes(ext ?? "");
        const msg = isImg
          ? await this.bot.api.sendPhoto(chatId, new InputFile(f))
          : await this.bot.api.sendDocument(chatId, new InputFile(f));
        ids.push(msg.message_id);
      }
    }
    let filesJson: string | undefined;
    if (workspaceId && req.files?.length) {
      const attachments: ChatAttachment[] = [];
      for (const path of req.files) {
        try {
          const meta = this.deps.uploads.registerExistingFile({
            path, origin: "agent", workspaceId,
          });
          const att: ChatAttachment = { file_id: meta.file_id, size: meta.size };
          if (meta.mime) att.mime = meta.mime;
          if (meta.name) att.name = meta.name;
          attachments.push(att);
        } catch {
          /* skip files that can't be stat'd */
        }
      }
      if (attachments.length > 0) filesJson = JSON.stringify(attachments);
    }
    if (workspaceId) {
      this.deps.dispatcher.recordOutbound({
        workspaceId,
        chatId: req.chat_id,
        tgMessageId: ids[0] ?? 0,
        text: req.text,
        filesJson,
        agent: req.agent ?? "main",
      });
    }
    return { message_ids: ids };
  }

  async edit(req: EditMessageRequest): Promise<void> {
    this.typing.stop(req.chat_id);
    await this.bot.api.editMessageText(
      Number(req.chat_id),
      req.message_id,
      req.text,
    );
  }

  async react(req: ReactRequest): Promise<void> {
    this.typing.stop(req.chat_id);
    await this.bot.api.setMessageReaction(
      Number(req.chat_id),
      req.message_id,
      [{ type: "emoji", emoji: req.emoji as never }],
    );
  }

  async download(req: DownloadRequest): Promise<DownloadResult> {
    const file = await this.bot.api.getFile(req.file_id);
    if (!file.file_path) throw new Error("file_path missing");
    const local = `${INBOX}/${req.file_id}`;
    mkdirSync(dirname(local), { recursive: true });
    const data = await fetch(
      `https://api.telegram.org/file/bot${this.deps.botToken}/${file.file_path}`,
    );
    await writeFile(local, new Uint8Array(await data.arrayBuffer()));
    return { path: local, size_bytes: file.file_size };
  }

  async start(): Promise<void> {
    await this.bot.api.setMyCommands([
      { command: "ws", description: "Список воркспейсов / переключение" },
      { command: "approvals", description: "Approvals через TG: статус / on / off" },
      { command: "allowlist", description: "Правила авто-approve (tool allowlist)" },
      { command: "allow", description: "Добавить allow-правило: /allow <tool> [substring]" },
      { command: "deny", description: "Добавить deny-правило: /deny <tool> [substring]" },
      { command: "yolo", description: "YOLO: разрешить Claude всё (on / off)" },
    ]);
    await this.bot.api.deleteWebhook({ drop_pending_updates: true });
    await this.bot.start({
      allowed_updates: ["message", "edited_message", "callback_query"],
      drop_pending_updates: true,
    });
  }

  async stop(): Promise<void> {
    await this.bot.stop();
  }
}

function chunk(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
  return out;
}
