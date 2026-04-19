import { useEffect, useState } from "react";
import type { WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useAppTheme } from "../lib/theme";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { TaskList } from "../ui/TaskList";
import { useTasks } from "../chat/hooks/useTasks";

function relTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 30_000) return "только что";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function Tasks({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}): JSX.Element {
  const theme = useAppTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    api.workspaces().then((ws) => {
      setWorkspaces(ws);
      const def = ws.find((w) => w.is_default) ?? ws[0];
      if (def) setCurrent(def.id);
    });
  }, [api]);

  useEffect(() => {
    if (!current) return;
    const token = api.getToken();
    if (token) live.connect(token, current);
    const off = live.onMessage((m) => {
      if (m.type === "workspace_update") {
        setWorkspaces((ws) =>
          ws.map((w) => (w.id === m.workspace.id ? m.workspace : w)),
        );
      }
    });
    return () => {
      off();
      live.close();
    };
  }, [current, api, live]);

  const { snapshot, loading, refresh } = useTasks(api, live, current);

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
      <div
        style={{
          padding: "10px 12px 4px",
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
        }}
      >
        <span
          style={{
            fontSize: 11,
            color: theme.textMuted,
            letterSpacing: 0.3,
            textTransform: "uppercase",
          }}
        >
          План
        </span>
        {snapshot && (
          <span style={{ fontSize: 11, color: theme.textMuted }}>
            обновлён {relTime(snapshot.updated_at)}
          </span>
        )}
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {loading && !snapshot ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: theme.textMuted,
              fontSize: 13,
            }}
          >
            Загрузка…
          </div>
        ) : (
          <TaskList
            theme={theme}
            tasks={snapshot?.tasks ?? []}
            onRefresh={refresh}
          />
        )}
      </div>
    </div>
  );
}
