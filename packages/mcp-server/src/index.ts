import { Server } from "@modelcontextprotocol/sdk/server/index.js";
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
  ReactRequest,
  ReplyRequest,
  StatusEventInput,
} from "@mcp-tg/shared";
import { DaemonClient } from "./daemon-client";
import { toolSchemas } from "./tools/schema";

const cwd = process.cwd();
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
    emitChannelMessage(inbound);
  },
  onShutdown: (reason) => {
    process.stderr.write(`daemon closed session: ${reason}\n`);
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
          text: `error: ${String(e)}\n\nЕсли демон не запущен — выполни: bun run --cwd <repo>/packages/daemon start`,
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

  server
    .notification({
      method: "notifications/claude/channel",
      params: {
        content: inbound.text ?? "",
        meta,
      },
    })
    .catch((err: unknown) => {
      process.stderr.write(
        `mcp-telegram: failed to deliver inbound to Claude: ${String(err)}\n`,
      );
    });
}
