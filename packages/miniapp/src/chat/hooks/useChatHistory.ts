import { useEffect, useRef, useState, useCallback } from "react";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";
import type { ChatMessage, ChatToolEvent } from "@mcp-tg/shared";

export type FeedItem =
  | { kind: "message"; data: ChatMessage; sortKey: number }
  | { kind: "tool"; data: ChatToolEvent; sortKey: number };

export interface UseChatHistoryArgs {
  api: ApiClient;
  live: LiveClient;
  workspaceId: string | null;
}

export interface UseChatHistoryResult {
  items: FeedItem[];
  loading: boolean;
  error: string | null;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  applyOptimistic: (m: ChatMessage) => void;
  replaceOptimistic: (correlationId: string, real: ChatMessage) => void;
  removeOptimistic: (correlationId: string) => void;
}

export function useChatHistory({ api, live, workspaceId }: UseChatHistoryArgs): UseChatHistoryResult {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seenMsg = useRef<Set<number>>(new Set());
  const seenTool = useRef<Set<number>>(new Set());
  const seenCorrelation = useRef<Map<string, number>>(new Map());

  const append = useCallback((next: FeedItem[]) => {
    setItems((prev) => mergeSorted(prev, next));
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    setItems([]); setCursor(null); setHasMore(true);
    seenMsg.current = new Set(); seenTool.current = new Set(); seenCorrelation.current = new Map();
    setLoading(true);
    api.messagesPage(workspaceId, null, 50)
      .then((page) => {
        const out: FeedItem[] = [];
        for (const m of page.messages) {
          if (seenMsg.current.has(m.id)) continue;
          seenMsg.current.add(m.id);
          if (m.correlation_id) seenCorrelation.current.set(m.correlation_id, m.id);
          out.push({ kind: "message", data: m, sortKey: m.ts });
        }
        for (const t of page.tool_events) {
          if (seenTool.current.has(t.id)) continue;
          seenTool.current.add(t.id);
          out.push({ kind: "tool", data: t, sortKey: t.ts });
        }
        append(out);
        setCursor(page.next_cursor);
        setHasMore(!!page.next_cursor);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [workspaceId, api, append]);

  useEffect(() => {
    if (!workspaceId) return;
    const unsub = live.onMessage((m) => {
      if (typeof m !== "object" || m === null) return;
      const ev = m as { type?: string; workspace_id?: string };
      if (ev.workspace_id !== workspaceId) return;
      if (ev.type === "message.appended") {
        const k = ev as never as { kind: "message"|"tool"; message?: ChatMessage; tool_event?: ChatToolEvent };
        if (k.kind === "message" && k.message) {
          const msg = k.message;
          if (seenMsg.current.has(msg.id)) return;
          if (msg.correlation_id) {
            const tmpId = seenCorrelation.current.get(msg.correlation_id);
            if (tmpId !== undefined && tmpId < 0) {
              seenCorrelation.current.set(msg.correlation_id, msg.id);
              seenMsg.current.add(msg.id);
              setItems((prev) => resort(prev.map((it) =>
                it.kind === "message" && it.data.id === tmpId
                  ? { kind: "message", data: msg, sortKey: msg.ts }
                  : it,
              )));
              return;
            }
            seenCorrelation.current.set(msg.correlation_id, msg.id);
          }
          seenMsg.current.add(msg.id);
          append([{ kind: "message", data: msg, sortKey: msg.ts }]);
        } else if (k.kind === "tool" && k.tool_event) {
          if (seenTool.current.has(k.tool_event.id)) return;
          seenTool.current.add(k.tool_event.id);
          append([{ kind: "tool", data: k.tool_event, sortKey: k.tool_event.ts }]);
        }
      } else if (ev.type === "message.updated") {
        const k = ev as never as { message: ChatMessage };
        setItems((prev) => prev.map((it) => (it.kind === "message" && it.data.id === k.message.id
          ? { kind: "message", data: k.message, sortKey: k.message.ts } : it)));
      }
    });
    return () => { unsub(); };
  }, [workspaceId, live, append]);

  const loadMore = useCallback(async () => {
    if (!workspaceId || !cursor || loading) return;
    setLoading(true);
    try {
      const page = await api.messagesPage(workspaceId, cursor, 50);
      const out: FeedItem[] = [];
      for (const m of page.messages) {
        if (seenMsg.current.has(m.id)) continue;
        seenMsg.current.add(m.id);
        out.push({ kind: "message", data: m, sortKey: m.ts });
      }
      for (const t of page.tool_events) {
        if (seenTool.current.has(t.id)) continue;
        seenTool.current.add(t.id);
        out.push({ kind: "tool", data: t, sortKey: t.ts });
      }
      append(out);
      setCursor(page.next_cursor);
      setHasMore(!!page.next_cursor);
    } finally { setLoading(false); }
  }, [api, workspaceId, cursor, loading, append]);

  const applyOptimistic = useCallback((m: ChatMessage) => {
    seenMsg.current.add(m.id);
    if (m.correlation_id) seenCorrelation.current.set(m.correlation_id, m.id);
    append([{ kind: "message", data: m, sortKey: m.ts }]);
  }, [append]);

  const replaceOptimistic = useCallback((correlationId: string, real: ChatMessage) => {
    const tmpId = seenCorrelation.current.get(correlationId);
    seenCorrelation.current.set(correlationId, real.id);
    seenMsg.current.add(real.id);
    setItems((prev) => resort(prev.map((it) =>
      it.kind === "message" && it.data.id === tmpId ? { kind: "message", data: real, sortKey: real.ts } : it,
    )));
  }, []);

  const removeOptimistic = useCallback((correlationId: string) => {
    const tmpId = seenCorrelation.current.get(correlationId);
    if (tmpId === undefined) return;
    seenCorrelation.current.delete(correlationId);
    setItems((prev) => prev.filter((it) => !(it.kind === "message" && it.data.id === tmpId)));
  }, []);

  return { items, loading, error, loadMore, hasMore, applyOptimistic, replaceOptimistic, removeOptimistic };
}

function mergeSorted(a: FeedItem[], b: FeedItem[]): FeedItem[] {
  return resort([...a, ...b]);
}

function resort(items: FeedItem[]): FeedItem[] {
  return [...items].sort((x, y) => x.sortKey - y.sortKey);
}
