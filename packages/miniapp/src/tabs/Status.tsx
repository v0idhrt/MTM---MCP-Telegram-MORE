import { useEffect, useState } from "react";
import type { StatusEventRecord, WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { StatusTree } from "../ui/StatusTree";

export function Status({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}) {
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
    <div style={{ padding: 12 }}>
      <WorkspaceSelector
        workspaces={workspaces}
        current={current}
        onChange={(id) => {
          setCurrent(id);
          api.setDefaultWorkspace(id);
        }}
      />
      <div style={{ marginTop: 12 }}>
        <StatusTree events={events} />
      </div>
    </div>
  );
}
