import type { AgentStateSnapshot } from "@mcp-tg/shared";
import type { ChatTheme } from "../lib/theme";

export interface StickyStatusBarProps {
  snapshot: AgentStateSnapshot | null;
  theme: ChatTheme;
}

export function StickyStatusBar({ snapshot, theme }: StickyStatusBarProps) {
  if (!snapshot || snapshot.active_sessions.length === 0) return null;

  const n = snapshot.active_sessions.length;
  let text: string;
  if (n === 1) {
    const s = snapshot.active_sessions[0]!;
    const label = s.agent_label ?? "main";
    const tool = s.current_tool
      ? `${s.current_tool.tool_name}${s.current_tool.args_summary ? " · " + s.current_tool.args_summary : ""}`
      : "thinking…";
    text = `${label}: ${tool}`;
  } else {
    const main = snapshot.active_sessions.find((s) => s.parent_agent == null || s.parent_agent === "main");
    const subCount = main ? n - 1 : n;
    text = `main + ${subCount} subagents`;
  }

  return (
    <div
      style={{
        position: "sticky",
        top: 0,
        zIndex: 10,
        background: theme.bg2,
        borderBottom: `1px solid ${theme.border}`,
        padding: "6px 10px",
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        color: theme.text,
      }}
      data-testid="sticky-status-bar"
    >
      <span
        style={{
          width: 6, height: 6, borderRadius: "50%",
          background: theme.accent,
          animation: "mcp-pulse 1.4s infinite",
        }}
      />
      <span>{text}</span>
    </div>
  );
}
