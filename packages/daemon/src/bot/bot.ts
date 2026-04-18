import { Bot, InputFile } from "grammy";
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

const INBOX = `${process.env.HOME}/.mcp-tg/inbox`;
const MAX_TEXT = 4000;

export interface TgBotDeps {
  botToken: string;
  router: InboundRouter;
  messages: MessagesRepo;
}

export class TgBot {
  readonly bot: Bot;

  constructor(private deps: TgBotDeps) {
    this.bot = new Bot(deps.botToken);
    this.registerHandlers();
  }

  private registerHandlers(): void {
    this.bot.on("message", async (ctx) => {
      const msg = ctx.message;
      if (!msg.from) return;
      const user = { id: msg.from.id, username: msg.from.username };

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

      if (r.type === "pairing_code") {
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
          "Нет активной Claude-сессии или выбранного воркспейса. Запусти `claude --channels plugin:mcp-telegram@…` или выбери /ws в MiniApp.",
        );
      }
    });
  }

  async reply(req: ReplyRequest): Promise<ReplyResult> {
    const ids: number[] = [];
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
    return { message_ids: ids };
  }

  async edit(req: EditMessageRequest): Promise<void> {
    await this.bot.api.editMessageText(
      Number(req.chat_id),
      req.message_id,
      req.text,
    );
  }

  async react(req: ReactRequest): Promise<void> {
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
    await this.bot.start({ allowed_updates: ["message", "edited_message"] });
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
