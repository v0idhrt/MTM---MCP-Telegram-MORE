import { useEffect, useRef, useState } from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import type { WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useAppTheme } from "../lib/theme";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { StatusDashboard } from "../ui/StatusDashboard";
import { StatusFeed } from "../ui/StatusFeed";
import { useStatusSummary } from "../chat/hooks/useStatusSummary";
import { useStatusFeed } from "../chat/hooks/useStatusFeed";

export function Status({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}): JSX.Element {
  const theme = useAppTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const feedRef = useRef<VirtuosoHandle | null>(null);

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

  const { summary } = useStatusSummary(api, live, current);
  const { events, loading } = useStatusFeed(api, live, current);

  const scrollToFirstApproval = (): void => {
    const idx = events.findIndex((e) => e.kind === "approval");
    if (idx >= 0) feedRef.current?.scrollToIndex({ index: idx, align: "start" });
  };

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
      <StatusDashboard
        theme={theme}
        summary={summary}
        onApprovalsClick={scrollToFirstApproval}
      />
      <div
        style={{
          padding: "10px 12px 4px",
          fontSize: 11,
          color: theme.textMuted,
          letterSpacing: 0.3,
          textTransform: "uppercase",
        }}
      >
        Активность
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <StatusFeed
          ref={feedRef}
          theme={theme}
          events={events}
          loading={loading}
        />
      </div>
    </div>
  );
}
