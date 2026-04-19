import type { ChatMessage } from "@mcp-tg/shared";
import { AgentPill } from "./AgentPill";
import { AttachmentTile } from "./AttachmentTile";
import { MarkdownView } from "./MarkdownView";
import type { ChatTheme } from "./lib/theme";

export interface MessageBubbleProps {
  msg: ChatMessage;
  theme: ChatTheme;
  status?: "sending" | "failed" | "ok";
  onRetry?: () => void;
  onDiscard?: () => void;
  fileUrl?: (id: string) => string;
}

export function MessageBubble({ msg, theme, status, onRetry, onDiscard, fileUrl }: MessageBubbleProps) {
  const isUser = msg.direction === "inbound";
  return (
    <div style={{
      display: "flex",
      justifyContent: isUser ? "flex-end" : "flex-start",
      padding: "2px 0",
    }}>
      <div style={{
        maxWidth: "78%",
        background: isUser ? theme.bubbleUser : theme.bubbleClaude,
        color: isUser ? theme.bubbleUserText : theme.text,
        padding: "7px 10px",
        borderRadius: 14,
        ...(isUser ? { borderBottomRightRadius: 4 } : { borderBottomLeftRadius: 4 }),
        opacity: status === "sending" ? 0.6 : 1,
      }}>
        {!isUser && <AgentPill agent={msg.agent} />}
        {isUser ? (
          <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, lineHeight: 1.4 }}>
            {msg.text}
          </div>
        ) : msg.text ? (
          <MarkdownView source={msg.text} />
        ) : null}
        {msg.attachments.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
            {msg.attachments.map((a) => (
              <AttachmentTile key={a.file_id} att={a} theme={theme} fileUrl={fileUrl ?? ((id) => `/api/files/${id}`)} />
            ))}
          </div>
        )}
        <div style={{ fontSize: 10, marginTop: 2, opacity: 0.7, textAlign: isUser ? "right" : "left" }}>
          {fmtTime(msg.ts)}{status === "sending" ? " · ⏳" : ""}{status === "failed" ? " · ⚠️ failed" : ""}
        </div>
        {status === "failed" && (
          <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
            <button onClick={onRetry} style={btn(theme)}>Retry</button>
            <button onClick={onDiscard} style={btn(theme)}>Discard</button>
          </div>
        )}
      </div>
    </div>
  );
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function btn(theme: ChatTheme): React.CSSProperties {
  return {
    background: theme.bg2, color: theme.text,
    border: `1px solid ${theme.border}`, borderRadius: 8, padding: "2px 8px", fontSize: 11,
  };
}
