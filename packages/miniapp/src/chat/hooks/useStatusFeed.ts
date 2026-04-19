import { useEffect, useState } from "react";
import type { StatusEventRecord } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

const CAP = 200;

export function useStatusFeed(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { events: StatusEventRecord[]; loading: boolean; error: string | null } {
  const [events, setEvents] = useState<StatusEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) {
      setEvents([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .status(workspaceId)
      .then((r) => {
        if (cancelled) return;
        setEvents(r.events);
        setError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e instanceof Error ? e.message : e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const off = live.onMessage((m) => {
      if (m.type === "status_event" && m.workspace_id === workspaceId) {
        setEvents((prev) => [m.event, ...prev].slice(0, CAP));
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { events, loading, error };
}
