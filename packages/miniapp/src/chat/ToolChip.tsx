import type { ChatToolEvent } from "@mcp-tg/shared";
import { AgentPill } from "./AgentPill";
import type { ChatTheme } from "./lib/theme";

export interface ToolChipProps {
  tool: ChatToolEvent;
  theme: ChatTheme;
  onClick?: () => void;
}

export function ToolChip({ tool, theme, onClick }: ToolChipProps) {
  const dotColor = tool.phase === "error" ? "#ff3b30"
    : tool.phase === "done" ? "#34c759"
    : tool.phase === "progress" ? "#ff9500"
    : "#8a8a8e";
  return (
    <div onClick={onClick} style={{
      cursor: onClick ? "pointer" : "default",
      alignSelf: "flex-start",
      background: theme.bg2,
      border: `1px solid ${theme.border}`,
      borderRadius: 10,
      padding: "5px 9px",
      fontSize: 11,
      color: theme.textMuted,
      display: "inline-flex",
      gap: 6,
      alignItems: "center",
      maxWidth: "78%",
    }}>
      <span style={{ width: 6, height: 6, background: dotColor, borderRadius: "50%" }} />
      <AgentPill agent={tool.agent} />
      <code style={{ color: theme.accent, fontFamily: "ui-monospace, monospace", fontSize: 10.5 }}>{tool.tool_name}</code>
      {tool.args_summary && <span style={{ color: theme.text, opacity: 0.85 }}>{tool.args_summary}</span>}
      {tool.duration_ms != null && <span style={{ marginLeft: "auto", opacity: 0.7 }}>{(tool.duration_ms / 1000).toFixed(1)}s</span>}
    </div>
  );
}
