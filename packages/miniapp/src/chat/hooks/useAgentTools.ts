import { useEffect, useState } from "react";
import type { ToolEvent } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useAgentTools(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
  agent: string | null,
): { events: ToolEvent[] } {
  const [events, setEvents] = useState<ToolEvent[]>([]);

  useEffect(() => {
    if (!workspaceId || !agent) {
      setEvents([]);
      return;
    }
    let cancelled = false;
    api.getToolEvents(workspaceId, agent, 50).then((page) => {
      if (cancelled) return;
      setEvents(page.events.slice().reverse());
    });
    live.subscribeTools(agent);
    const off = live.onMessage((m) => {
      if (m.type === "tool_event" && m.event.agent === agent) {
        setEvents((prev) => [...prev, m.event]);
      }
    });
    return () => {
      cancelled = true;
      live.unsubscribeTools(agent);
      off();
    };
  }, [api, live, workspaceId, agent]);

  return { events };
}
