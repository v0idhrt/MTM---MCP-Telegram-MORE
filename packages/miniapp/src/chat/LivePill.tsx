import type { StatusEventRecord } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export function LivePill({ event, theme }: { event: StatusEventRecord | null; theme: ChatTheme }) {
  if (!event || event.phase === "done" || event.phase === "error") return null;
  return (
    <div style={{
      background: theme.bg2,
      borderBottom: `1px solid ${theme.border}`,
      padding: "8px 12px",
      display: "flex",
      gap: 8,
      alignItems: "center",
      fontSize: 12,
      color: theme.text,
    }}>
      <span style={{
        width: 10, height: 10, borderRadius: "50%",
        border: `2px solid ${theme.accent}`, borderTopColor: "transparent",
        display: "inline-block",
        animation: "spin 1s linear infinite",
      }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <strong style={{ fontWeight: 500 }}>{event.title}</strong>
      {event.detail && <span style={{ opacity: 0.7 }}>· {event.detail}</span>}
      {typeof event.progress === "number" && (
        <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
          {Math.round(event.progress * 100)}%
        </span>
      )}
    </div>
  );
}
