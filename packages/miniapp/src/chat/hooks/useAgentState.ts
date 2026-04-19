import { useEffect, useState } from "react";
import type { AgentStateSnapshot } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useAgentState(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { snapshot: AgentStateSnapshot | null } {
  const [snapshot, setSnapshot] = useState<AgentStateSnapshot | null>(null);

  useEffect(() => {
    if (!workspaceId) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    api.getAgentSessions(workspaceId, true).then((sessions) => {
      if (cancelled) return;
      setSnapshot({
        workspace_id: workspaceId,
        active_sessions: sessions.map((s) => ({
          agent: s.agent,
          agent_label: s.agent_label,
          parent_agent: s.parent_agent,
          started_at: s.started_at,
          current_tool: null,
        })),
      });
    });
    const off = live.onMessage((m) => {
      if (m.type === "agent_state" && m.snapshot.workspace_id === workspaceId) {
        setSnapshot(m.snapshot);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { snapshot };
}
