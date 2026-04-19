export const toolSchemas = {
  reply: {
    name: "reply",
    description:
      "Send a Telegram message to a chat. Supports chunking long text and optional file attachments.",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        text: { type: "string" },
        reply_to: { type: "number" },
        files: { type: "array", items: { type: "string" } },
        agent: { type: "string" },
      },
      required: ["chat_id", "text"],
    },
  },
  edit_message: {
    name: "edit_message",
    description: "Edit a previously sent bot message.",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        message_id: { type: "number" },
        text: { type: "string" },
        agent: { type: "string" },
      },
      required: ["chat_id", "message_id", "text"],
    },
  },
  react: {
    name: "react",
    description: "Add an emoji reaction to a message (Telegram whitelist).",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        message_id: { type: "number" },
        emoji: { type: "string" },
        agent: { type: "string" },
      },
      required: ["chat_id", "message_id", "emoji"],
    },
  },
  download_attachment: {
    name: "download_attachment",
    description:
      "Download a Telegram file by file_id and return a local absolute path.",
    inputSchema: {
      type: "object",
      properties: { file_id: { type: "string" } },
      required: ["file_id"],
    },
  },
  screenshot: {
    name: "screenshot",
    description:
      "Capture the user's desktop as a PNG on the machine running the daemon. Returns an absolute local path; read it with the standard file-read tool. If `monitor` is provided (id from list_monitors), captures only that monitor; otherwise captures all monitors combined. Supports Linux (grim/scrot/gnome-screenshot), macOS (screencapture), Windows (PowerShell).",
    inputSchema: {
      type: "object",
      properties: {
        monitor: { type: "string", description: "Monitor id from list_monitors" },
        agent: { type: "string" },
      },
    },
  },
  list_monitors: {
    name: "list_monitors",
    description:
      "List attached monitors with id, name, resolution, and primary flag. Use the returned `id` as the `monitor` argument of `screenshot`.",
    inputSchema: {
      type: "object",
      properties: { agent: { type: "string" } },
    },
  },
  status: {
    name: "status",
    description:
      "Publish a structured status event to the MiniApp Status tab. Use to report start/progress/waiting/done/error phases. Subagents should set `agent` to their name.",
    inputSchema: {
      type: "object",
      properties: {
        phase: {
          type: "string",
          enum: ["start", "progress", "waiting", "done", "error"],
        },
        title: { type: "string" },
        detail: { type: "string" },
        progress: { type: "number" },
        tags: { type: "array", items: { type: "string" } },
        correlation_id: { type: "string" },
        agent: { type: "string" },
        parent_agent: { type: "string" },
      },
      required: ["phase", "title"],
    },
  },
} as const;
