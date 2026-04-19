import type { ChatTheme } from "../lib/theme";

export interface StatusCardProps {
  theme: ChatTheme;
  label: string;
  value: string;
  secondary?: string;
  tone?: "neutral" | "accent" | "warn" | "danger";
  onClick?: () => void;
}

export function StatusCard({
  theme,
  label,
  value,
  secondary,
  tone = "neutral",
  onClick,
}: StatusCardProps): JSX.Element {
  const valueColor =
    tone === "danger"
      ? theme.danger
      : tone === "accent"
        ? theme.accent
        : theme.text;
  const bg = tone === "warn" ? "rgba(255,176,32,0.12)" : "transparent";
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      style={{
        minWidth: 132,
        flex: "0 0 auto",
        textAlign: "left",
        padding: "10px 12px",
        border: `1px solid ${theme.border}`,
        borderRadius: 14,
        background: bg,
        color: theme.text,
        cursor: onClick ? "pointer" : "default",
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <span style={{ fontSize: 11, color: theme.textMuted, letterSpacing: 0.2 }}>
        {label}
      </span>
      <span style={{ fontSize: 18, fontWeight: 600, color: valueColor }}>
        {value}
      </span>
      {secondary && (
        <span style={{ fontSize: 11, color: theme.textMuted }}>{secondary}</span>
      )}
    </Tag>
  );
}
