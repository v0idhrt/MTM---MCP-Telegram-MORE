import { useMemo, useState } from "react";
import { ApiClient } from "./lib/api";
import { LiveClient } from "./lib/ws";
import { useAuth } from "./lib/useAuth";
import { useApprovals } from "./chat/hooks/useApprovals";
import { Status } from "./tabs/Status";
import { Chat } from "./tabs/Chat";
import { Tasks } from "./tabs/Tasks";

export function App() {
  const base = location.origin;
  const api = useMemo(() => new ApiClient(base), [base]);
  const live = useMemo(() => new LiveClient(base), [base]);
  const { status, error } = useAuth(api);
  const [tab, setTab] = useState<"status" | "chat" | "tasks">("status");
  const approvals = useApprovals(api, live);
  const pendingCount = approvals.pending.length;

  if (status === "loading") {
    return <div style={{ padding: 16 }}>Авторизация…</div>;
  }
  if (status === "error") {
    return (
      <div style={{ padding: 16, color: "crimson" }}>Ошибка: {error}</div>
    );
  }

  return (
    <div>
      <nav style={{ display: "flex", borderBottom: "1px solid #eee" }}>
        {(["status", "chat", "tasks"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: 10,
              border: "none",
              background: tab === t ? "#f5f5f5" : "transparent",
              fontWeight: tab === t ? 600 : 400,
            }}
          >
            {t === "status" ? `Status${pendingCount ? ` (${pendingCount})` : ""}` : t === "chat" ? "Chat" : "Tasks"}
          </button>
        ))}
      </nav>
      {tab === "status" && <Status api={api} live={live} />}
      {tab === "chat" && <Chat api={api} live={live} />}
      {tab === "tasks" && <Tasks />}
    </div>
  );
}
