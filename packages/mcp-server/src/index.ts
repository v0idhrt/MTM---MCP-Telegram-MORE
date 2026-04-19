import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const debugDir = join(homedir(), ".mcp-tg", "logs");
mkdirSync(debugDir, { recursive: true });
const debugPath = join(debugDir, `mcp-server-${process.pid}.log`);
function dlog(msg: string): void {
  try {
    appendFileSync(debugPath, `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}
dlog(`startup pid=${process.pid} cwd=${process.cwd()}`);

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import type {
  DownloadRequest,
  EditMessageRequest,
  InboundMessage,
  ListMonitorsRequest,
  ReactRequest,
  ReplyRequest,
  ScreenshotRequest,
  StatusEventInput,
} from "@mcp-tg/shared";
import { DaemonClient } from "./daemon-client";
import { trySpawnDaemon } from "./spawn-daemon";
import { toolSchemas } from "./tools/schema";

const cwd = resolveProjectRoot(process.cwd());
const slug = computeSlug(cwd);
const name = basename(cwd);
const sessionToken = crypto.randomUUID();
const daemonUrl = process.env.MCP_TG_DAEMON_URL ?? "ws://127.0.0.1:17080";

const daemon = new DaemonClient({
  url: `${daemonUrl}/mcp?workspace=${slug}&token=${sessionToken}&path=${encodeURIComponent(cwd)}&name=${encodeURIComponent(name)}`,
  hello: {
    workspace_slug: slug,
    session_token: sessionToken,
    project_path: cwd,
    name_hint: name,
    version: "0.0.1",
  },
  onInbound: (inbound) => {
    dlog(`inbound received: ${JSON.stringify(inbound)}`);
    emitChannelMessage(inbound);
  },
  onShutdown: (reason) => {
    process.stderr.write(`daemon closed session: ${reason}\n`);
  },
  autoSpawn: () => {
    const ok = trySpawnDaemon();
    if (ok) dlog("daemon not reachable, spawned detached");
    return ok;
  },
});
daemon.connect();

const server = new Server(
  { name: "mcp-telegram", version: "0.0.1" },
  {
    capabilities: {
      tools: {},
      experimental: {
        "claude/channel": {},
      },
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.values(toolSchemas),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const toolName = req.params.name;
  const args = (req.params.arguments ?? {}) as Record<string, unknown>;
  try {
    if (toolName === "status") {
      daemon.sendStatus(args as unknown as StatusEventInput);
      return { content: [{ type: "text", text: "status published" }] };
    }
    if (toolName === "reply") {
      const r = await daemon.call("reply", args as unknown as ReplyRequest);
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    if (toolName === "edit_message") {
      await daemon.call("edit_message", args as unknown as EditMessageRequest);
      return { content: [{ type: "text", text: "edited" }] };
    }
    if (toolName === "react") {
      await daemon.call("react", args as unknown as ReactRequest);
      return { content: [{ type: "text", text: "reacted" }] };
    }
    if (toolName === "download_attachment") {
      const r = await daemon.call(
        "download_attachment",
        args as unknown as DownloadRequest,
      );
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    if (toolName === "screenshot") {
      const r = await daemon.call(
        "screenshot",
        args as unknown as ScreenshotRequest,
      );
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    if (toolName === "list_monitors") {
      const r = await daemon.call(
        "list_monitors",
        args as unknown as ListMonitorsRequest,
      );
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    return {
      isError: true,
      content: [{ type: "text", text: `unknown tool ${toolName}` }],
    };
  } catch (e) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `error: ${String(e)}\n\nДемон автоматически поднимается при первом запуске. Если ошибка повторяется — проверь ~/.mcp-tg/logs/daemon.log.`,
        },
      ],
    };
  }
});

await server.connect(new StdioServerTransport());

function computeSlug(p: string): string {
  const base = basename(p)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(p).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}

function resolveProjectRoot(start: string): string {
  try {
    const out = execFileSync("git", ["-C", start, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const root = out.trim();
    if (root) return root;
  } catch {
    // not a git repo or git unavailable — fall back
  }
  return start;
}

function emitChannelMessage(inbound: InboundMessage): void {
  const meta: Record<string, string> = {
    chat_id: inbound.chat_id,
    message_id: String(inbound.message_id),
    user: inbound.username ?? String(inbound.user_id),
    user_id: String(inbound.user_id),
    ts: new Date(inbound.ts * 1000).toISOString(),
  };
  if (inbound.image_path) meta.image_path = inbound.image_path;
  if (inbound.attachment_file_id) meta.attachment_file_id = inbound.attachment_file_id;
  if (inbound.attachments && inbound.attachments.length > 0) {
    if (!meta.image_path) {
      const firstImg = inbound.attachments.find((a) => a.mime?.startsWith("image/"));
      if (firstImg) meta.image_path = firstImg.path;
    }
    meta.attachments = JSON.stringify(
      inbound.attachments.map((a) => ({
        path: a.path,
        mime: a.mime,
        size: a.size,
        name: a.name,
      })),
    );
  }

  dlog(`sending channel notification content=${JSON.stringify(inbound.text)} meta=${JSON.stringify(meta)}`);
  server
    .notification({
      method: "notifications/claude/channel",
      params: {
        content: inbound.text ?? "",
        meta,
      },
    })
    .then(() => dlog("notification sent ok"))
    .catch((err: unknown) => {
      dlog(`notification FAILED: ${String(err)}`);
      process.stderr.write(
        `mcp-telegram: failed to deliver inbound to Claude: ${String(err)}\n`,
      );
    });
}
