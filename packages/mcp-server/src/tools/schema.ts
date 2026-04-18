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
