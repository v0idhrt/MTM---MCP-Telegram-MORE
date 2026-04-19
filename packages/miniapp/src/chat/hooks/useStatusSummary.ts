import { useEffect, useState, useCallback, useRef } from "react";
import type { StatusSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

const POLL_MS = 15_000;

export function useStatusSummary(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { summary: StatusSummary | null; error: string | null; refresh: () => void } {
  const [summary, setSummary] = useState<StatusSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(true);

  const refresh = useCallback(() => {
    if (!workspaceId) return;
    api
      .statusSummary(workspaceId)
      .then((s) => {
        if (!activeRef.current) return;
        setSummary(s);
        setError(null);
      })
      .catch((e) => {
        if (!activeRef.current) return;
        setError(String(e instanceof Error ? e.message : e));
      });
  }, [api, workspaceId]);

  useEffect(() => {
    activeRef.current = true;
    if (!workspaceId) return;
    refresh();
    const t = setInterval(refresh, POLL_MS);
    const off = live.onMessage((m) => {
      if (
        (m.type === "status_event" && m.workspace_id === workspaceId) ||
        m.type === "workspace_update" ||
        m.type === "tunnel_url_changed"
      ) {
        refresh();
      }
    });
    return () => {
      activeRef.current = false;
      clearInterval(t);
      off();
    };
  }, [live, workspaceId, refresh]);

  return { summary, error, refresh };
}
