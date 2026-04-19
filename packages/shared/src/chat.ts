import * as v from "valibot";

export const MessageSourceSchema = v.picklist(["tg", "miniapp", "agent"]);
export type MessageSource = v.InferOutput<typeof MessageSourceSchema>;

export const ChatAttachmentSchema = v.object({
  file_id: v.string(),
  mime: v.optional(v.string()),
  size: v.number(),
  name: v.optional(v.string()),
  thumb_url: v.optional(v.string()),
});
export type ChatAttachment = v.InferOutput<typeof ChatAttachmentSchema>;

export const ChatMessageSchema = v.object({
  id: v.number(),
  workspace_id: v.string(),
  direction: v.picklist(["inbound", "outbound"]),
  text: v.nullable(v.string()),
  agent: v.nullable(v.string()),
  ts: v.number(),
  source: MessageSourceSchema,
  correlation_id: v.nullable(v.string()),
  attachments: v.array(ChatAttachmentSchema),
  reply_to_id: v.optional(v.number()),
});
export type ChatMessage = v.InferOutput<typeof ChatMessageSchema>;

export const ChatToolEventSchema = v.object({
  id: v.number(),
  workspace_id: v.string(),
  correlation_id: v.nullable(v.string()),
  agent: v.string(),
  parent_agent: v.nullable(v.string()),
  tool_name: v.string(),
  args_summary: v.nullable(v.string()),
  phase: v.picklist(["start", "progress", "done", "error"]),
  duration_ms: v.nullable(v.number()),
  detail: v.nullable(v.string()),
  ts: v.number(),
});
export type ChatToolEvent = v.InferOutput<typeof ChatToolEventSchema>;

export const ApprovalPromptSchema = v.object({
  id: v.string(),
  workspace_id: v.nullable(v.string()),
  tool_name: v.string(),
  params_preview: v.string(),
  version: v.number(),
  created_at: v.number(),
});
export type ApprovalPrompt = v.InferOutput<typeof ApprovalPromptSchema>;

export const ChatPageSchema = v.object({
  messages: v.array(ChatMessageSchema),
  tool_events: v.array(ChatToolEventSchema),
  next_cursor: v.nullable(v.string()),
});
export type ChatPage = v.InferOutput<typeof ChatPageSchema>;

export const ChatWsEventSchema = v.variant("type", [
  v.object({
    type: v.literal("message.appended"),
    workspace_id: v.string(),
    kind: v.literal("message"),
    message: ChatMessageSchema,
  }),
  v.object({
    type: v.literal("message.appended"),
    workspace_id: v.string(),
    kind: v.literal("tool"),
    tool_event: ChatToolEventSchema,
  }),
  v.object({
    type: v.literal("message.updated"),
    workspace_id: v.string(),
    message: ChatMessageSchema,
  }),
  v.object({
    type: v.literal("approval.pending"),
    workspace_id: v.nullable(v.string()),
    approval: ApprovalPromptSchema,
  }),
  v.object({
    type: v.literal("approval.resolved"),
    workspace_id: v.nullable(v.string()),
    id: v.string(),
    decision: v.picklist(["allow", "deny", "timeout"]),
    via: v.picklist(["telegram", "miniapp", "allowlist", "yolo", "timeout"]),
  }),
]);
export type ChatWsEvent = v.InferOutput<typeof ChatWsEventSchema>;
