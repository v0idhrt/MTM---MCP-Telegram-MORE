import type { ApprovalPrompt } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export function ApprovalCard({
  prompt, theme, onAllow, onDeny,
}: {
  prompt: ApprovalPrompt;
  theme: ChatTheme;
  onAllow: () => void;
  onDeny: () => void;
}) {
  return (
    <div style={{
      border: `1px solid ${theme.accent}`,
      borderRadius: 10,
      background: theme.bg2,
      padding: 10,
      margin: "6px 10px",
      display: "flex", flexDirection: "column", gap: 6,
    }}>
      <div style={{ fontSize: 12, color: theme.textMuted }}>
        Approval requested
      </div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{prompt.tool_name}</div>
      <pre style={{
        margin: 0, fontFamily: "ui-monospace, monospace", fontSize: 11,
        background: theme.bg, padding: 6, borderRadius: 6,
        maxHeight: 120, overflow: "auto", whiteSpace: "pre-wrap",
      }}>{prompt.params_preview}</pre>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button onClick={onDeny} style={btnStyle(theme, false)}>Deny</button>
        <button onClick={onAllow} style={btnStyle(theme, true)}>Allow</button>
      </div>
    </div>
  );
}

function btnStyle(theme: ChatTheme, primary: boolean): React.CSSProperties {
  return {
    background: primary ? theme.accent : theme.bg,
    color: primary ? theme.accentText : theme.text,
    border: `1px solid ${theme.border}`,
    padding: "4px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer",
  };
}
