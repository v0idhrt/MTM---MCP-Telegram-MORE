import type { WorkspaceSummary } from "@mcp-tg/shared";
import type { ChatTheme } from "../lib/theme";

interface Props {
  workspaces: WorkspaceSummary[];
  current: string | null;
  onChange: (id: string) => void;
  theme?: ChatTheme;
}

export function WorkspaceSelector({ workspaces, current, onChange, theme }: Props) {
  const t = theme;
  if (workspaces.length === 0) {
    return (
      <div
        style={{
          padding: "10px 12px",
          borderRadius: 10,
          background: t?.bg2 ?? "rgba(127,127,127,0.08)",
          color: t?.textMuted ?? "#888",
          fontSize: 12,
          lineHeight: 1.4,
        }}
      >
        Нет зарегистрированных воркспейсов — запусти Claude с <code>--channels</code>.
      </div>
    );
  }

  const active = workspaces.find((w) => w.id === current);
  const dotColor = (online: boolean): string => (online ? (t?.success ?? "#22c55e") : (t?.textMuted ?? "#888"));

  return (
    <label
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 36px 8px 12px",
        background: t?.bg2 ?? "#1e2a36",
        border: `1px solid ${t?.border ?? "rgba(255,255,255,0.1)"}`,
        borderRadius: 10,
        cursor: "pointer",
        fontSize: 13,
        color: t?.text ?? "#fff",
      }}
    >
      <span
        aria-hidden
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: dotColor(active?.online ?? false),
          boxShadow: active?.online ? `0 0 6px ${dotColor(true)}66` : "none",
          flexShrink: 0,
        }}
      />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {active ? (
          <>
            <span style={{ fontWeight: 500 }}>{active.name}</span>
            <span style={{ marginLeft: 6, color: t?.textMuted ?? "#888", fontSize: 11 }}>
              {active.id}
            </span>
          </>
        ) : (
          "Выбрать workspace"
        )}
      </span>
      <Chevron color={t?.textMuted ?? "#888"} />
      <select
        value={current ?? ""}
        onChange={(e) => onChange(e.target.value)}
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0,
          appearance: "none",
          width: "100%",
          height: "100%",
          background: "transparent",
          border: "none",
          padding: 0,
          margin: 0,
        }}
      >
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.online ? "● " : "○ "}{w.name} ({w.id})
          </option>
        ))}
      </select>
    </label>
  );
}

function Chevron({ color }: { color: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      style={{ position: "absolute", right: 12, pointerEvents: "none" }}
      aria-hidden
    >
      <path d="M3 4.5L6 7.5L9 4.5" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
