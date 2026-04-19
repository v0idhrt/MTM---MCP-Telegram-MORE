import { useAppTheme } from "../lib/theme";

export function Tasks() {
  const theme = useAppTheme();
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        color: theme.textMuted,
        background: theme.bg,
        fontSize: 13,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 14, color: theme.text, fontWeight: 500, marginBottom: 6 }}>
        Tasks — скоро
      </div>
      <div style={{ maxWidth: 260, lineHeight: 1.45 }}>
        Здесь будет синхронизация TodoWrite из активной Claude-сессии.
      </div>
    </div>
  );
}
