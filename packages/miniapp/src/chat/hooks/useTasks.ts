import { useEffect, useState, useCallback } from "react";
import type { TaskSnapshot } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useTasks(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): {
  snapshot: TaskSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [snapshot, setSnapshot] = useState<TaskSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!workspaceId) return;
    setLoading(true);
    api
      .getTasks(workspaceId)
      .then((s) => {
        setSnapshot(s);
        setError(null);
      })
      .catch((e) => setError(String(e instanceof Error ? e.message : e)))
      .finally(() => setLoading(false));
  }, [api, workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      setSnapshot(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getTasks(workspaceId)
      .then((s) => {
        if (cancelled) return;
        setSnapshot(s);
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
      if (m.type === "tasks_update" && m.workspace_id === workspaceId) {
        setSnapshot(m.snapshot);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { snapshot, loading, error, refresh };
}
