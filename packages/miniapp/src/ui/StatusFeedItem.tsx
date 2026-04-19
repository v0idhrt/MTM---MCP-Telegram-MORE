import { useState } from "react";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function iconFor(event: StatusEventRecord): string {
  if (event.kind === "approval") {
    if (event.phase === "done") return "✓";
    if (event.phase === "error") return "✗";
    return "⏳";
  }
  if (event.kind === "system") return "⚙";
  return "🛠";
}

export function StatusFeedItem({
  theme,
  event,
}: {
  theme: ChatTheme;
  event: StatusEventRecord;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const titleColor =
    event.phase === "error"
      ? theme.danger
      : event.phase === "start" && event.kind === "tool"
        ? theme.accent
        : theme.text;
  return (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      style={{
        width: "100%",
        textAlign: "left",
        background: "transparent",
        border: "none",
        borderBottom: `1px solid ${theme.border}`,
        padding: "10px 12px",
        color: theme.text,
        cursor: "pointer",
      }}
    >
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <span style={{ width: 22, color: theme.textMuted, fontSize: 14, textAlign: "center" }}>
          {iconFor(event)}
        </span>
        <span
          style={{
            flex: 1,
            color: titleColor,
            fontSize: 13,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {event.title}
        </span>
        <span style={{ fontSize: 11, color: theme.textMuted }}>
          {formatTime(event.created_at)}
        </span>
      </div>
      {open && (
        <div
          style={{
            marginLeft: 32,
            marginTop: 6,
            fontSize: 12,
            color: theme.textMuted,
            whiteSpace: "pre-wrap",
            fontFamily: "ui-monospace, Menlo, monospace",
          }}
        >
          {event.detail && <div>{event.detail}</div>}
          {event.correlation_id && <div>cid: {event.correlation_id}</div>}
          {event.tags && event.tags.length > 0 && <div>tags: {event.tags.join(", ")}</div>}
        </div>
      )}
    </button>
  );
}
