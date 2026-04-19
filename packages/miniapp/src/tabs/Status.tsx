import { useEffect, useState } from "react";
import type { StatusEventRecord, WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useAppTheme } from "../lib/theme";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { StatusTree } from "../ui/StatusTree";

export function Status({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}) {
  const theme = useAppTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [events, setEvents] = useState<StatusEventRecord[]>([]);

  useEffect(() => {
    api.workspaces().then((ws) => {
      setWorkspaces(ws);
      const def = ws.find((w) => w.is_default) ?? ws[0];
      if (def) setCurrent(def.id);
    });
  }, [api]);

  useEffect(() => {
    if (!current) return;
    api.status(current).then((r) => setEvents(r.events));
    const token = api.getToken();
    if (token) live.connect(token, current);
    const unsub = live.onMessage((m) => {
      if (m.type === "status_event" && m.workspace_id === current) {
        setEvents((prev) => [m.event, ...prev].slice(0, 200));
      } else if (m.type === "workspace_update") {
        setWorkspaces((ws) =>
          ws.map((w) => (w.id === m.workspace.id ? m.workspace : w)),
        );
      }
    });
    return () => {
      unsub();
      live.close();
    };
  }, [current, api, live]);

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        background: theme.bg,
        color: theme.text,
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <WorkspaceSelector
          theme={theme}
          workspaces={workspaces}
          current={current}
          onChange={(id) => {
            setCurrent(id);
            api.setDefaultWorkspace(id);
          }}
        />
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: 12 }}>
        {events.length === 0 ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "40px 20px",
              color: theme.textMuted,
              fontSize: 13,
              textAlign: "center",
            }}
          >
            Пока нет событий. Когда Claude начнёт работать, статус появится здесь.
          </div>
        ) : (
          <StatusTree events={events} />
        )}
      </div>
    </div>
  );
}
