import { useMemo, useState } from "react";
import { ApiClient } from "./lib/api";
import { LiveClient } from "./lib/ws";
import { useAuth } from "./lib/useAuth";
import { useAppTheme, type ChatTheme } from "./lib/theme";
import { useApprovals } from "./chat/hooks/useApprovals";
import { Status } from "./tabs/Status";
import { Chat } from "./tabs/Chat";
import { Tasks } from "./tabs/Tasks";

type TabId = "status" | "chat" | "tasks";

export function App() {
  const base = location.origin;
  const api = useMemo(() => new ApiClient(base), [base]);
  const live = useMemo(() => new LiveClient(base), [base]);
  const { status, error } = useAuth(api);
  const theme = useAppTheme();
  const [tab, setTab] = useState<TabId>("status");
  const approvals = useApprovals(api, live);
  const pendingCount = approvals.pending.length;

  if (status === "loading") {
    return (
      <Shell theme={theme}>
        <Centered theme={theme} text="Авторизация…" />
      </Shell>
    );
  }
  if (status === "error") {
    return (
      <Shell theme={theme}>
        <Centered theme={theme} text={`Ошибка: ${error}`} tone="danger" />
      </Shell>
    );
  }

  return (
    <Shell theme={theme}>
      <TabBar
        theme={theme}
        active={tab}
        onChange={setTab}
        statusBadge={pendingCount}
      />
      <main style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {tab === "status" && <Status api={api} live={live} />}
        {tab === "chat" && <Chat api={api} live={live} />}
        {tab === "tasks" && <Tasks api={api} live={live} />}
      </main>
    </Shell>
  );
}

function Shell({ theme, children }: { theme: ChatTheme; children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: "100dvh",
        background: theme.bg,
        color: theme.text,
        paddingTop: "env(safe-area-inset-top)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      {children}
    </div>
  );
}

function Centered({ theme, text, tone }: { theme: ChatTheme; text: string; tone?: "danger" }) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        color: tone === "danger" ? theme.danger : theme.textMuted,
        fontSize: 14,
      }}
    >
      {text}
    </div>
  );
}

const TAB_LABELS: Record<TabId, string> = {
  status: "Status",
  chat: "Chat",
  tasks: "Tasks",
};

function TabBar({
  theme,
  active,
  onChange,
  statusBadge,
}: {
  theme: ChatTheme;
  active: TabId;
  onChange: (id: TabId) => void;
  statusBadge: number;
}) {
  const ids: TabId[] = ["status", "chat", "tasks"];
  return (
    <nav
      style={{
        display: "flex",
        background: theme.bg,
        borderBottom: `1px solid ${theme.border}`,
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      {ids.map((id) => {
        const isActive = active === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            style={{
              flex: 1,
              position: "relative",
              padding: "12px 8px",
              border: "none",
              background: "transparent",
              color: isActive ? theme.text : theme.textMuted,
              fontWeight: isActive ? 600 : 500,
              fontSize: 13,
              letterSpacing: 0.2,
              transition: "color 150ms ease",
            }}
          >
            {TAB_LABELS[id]}
            {id === "status" && statusBadge > 0 && (
              <span
                style={{
                  marginLeft: 6,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  minWidth: 18,
                  height: 18,
                  padding: "0 5px",
                  background: theme.danger,
                  color: "#fff",
                  fontSize: 11,
                  fontWeight: 600,
                  borderRadius: 9,
                  verticalAlign: "middle",
                  lineHeight: 1,
                }}
              >
                {statusBadge}
              </span>
            )}
            {isActive && (
              <span
                style={{
                  position: "absolute",
                  left: "20%",
                  right: "20%",
                  bottom: -1,
                  height: 2,
                  background: theme.accent,
                  borderRadius: 2,
                }}
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}
