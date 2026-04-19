import { useEffect, useState, useMemo } from "react";
import type { ChatAttachment, StatusEventRecord, WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useChatHistory } from "./hooks/useChatHistory";
import { useChatSend } from "./hooks/useChatSend";
import { useApprovals } from "./hooks/useApprovals";
import { useChatTheme } from "./lib/theme";
import { MessageFeed } from "./MessageFeed";
import { LivePill } from "./LivePill";
import { StickyStatusBar } from "./StickyStatusBar";
import { useAgentState } from "./hooks/useAgentState";
import { Composer } from "./Composer";
import { AttachmentTile } from "./AttachmentTile";
import { ApprovalCard } from "./ApprovalCard";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";

export function Chat({ api, live }: { api: ApiClient; live: LiveClient }) {
  const theme = useChatTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [livePillEvent, setLivePillEvent] = useState<StatusEventRecord | null>(null);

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
    const unsub = live.onMessage((m) => {
      if (typeof m === "object" && m && (m as { type?: string }).type === "status_event") {
        const ev = (m as { event: StatusEventRecord; workspace_id: string });
        if (ev.workspace_id === current) setLivePillEvent(ev.event);
      }
    });
    return () => { unsub(); live.close(); };
  }, [current, api, live]);

  const history = useChatHistory({ api, live, workspaceId: current });
  const send = useChatSend({
    api, workspaceId: current,
    applyOptimistic: history.applyOptimistic,
    replaceOptimistic: history.replaceOptimistic,
    removeOptimistic: history.removeOptimistic,
  });

  const approvals = useApprovals(api, live);
  const { snapshot: agentSnapshot } = useAgentState(api, live, current);

  const [pending, setPending] = useState<ChatAttachment[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});

  const onPickFiles = async (files: FileList): Promise<void> => {
    for (const f of Array.from(files)) {
      try {
        const meta = await api.uploadFile(f, (loaded, total) => {
          setProgress((p) => ({ ...p, [f.name]: loaded / total }));
        });
        setPending((prev) => [...prev, meta]);
      } catch (e) {
        alert(`upload failed: ${String(e)}`);
      }
    }
  };

  const failedMap = useMemo(() => {
    const m = new Map<string, "failed">();
    for (const f of send.failed) m.set(f.correlation_id, "failed");
    return m;
  }, [send.failed]);

  const optimisticMap = useMemo(() => {
    const m = new Map<string, "sending">();
    for (const it of history.items) {
      if (it.kind === "message" && it.data.id < 0 && it.data.correlation_id) {
        if (!failedMap.has(it.data.correlation_id)) m.set(it.data.correlation_id, "sending");
      }
    }
    return m;
  }, [history.items, failedMap]);

  const isEmpty = history.items.length === 0 && approvals.pending.length === 0;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        background: theme.bg,
        color: theme.text,
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          background: theme.bg,
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <WorkspaceSelector
          theme={theme}
          workspaces={workspaces}
          current={current}
          onChange={(id) => { setCurrent(id); api.setDefaultWorkspace(id); }}
        />
      </div>
      <StickyStatusBar snapshot={agentSnapshot} theme={theme} />
      <LivePill event={livePillEvent} theme={theme} />
      {approvals.pending.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "6px 0" }}>
          {approvals.pending.map((p) => (
            <ApprovalCard
              key={p.id}
              prompt={p}
              theme={theme}
              onAllow={() => void approvals.decide(p.id, "allow")}
              onDeny={() => void approvals.decide(p.id, "deny")}
            />
          ))}
        </div>
      )}
      {isEmpty ? (
        <EmptyState theme={theme} hasWorkspace={!!current} />
      ) : (
        <MessageFeed
          items={history.items}
          theme={theme}
          onLoadMore={history.hasMore ? () => void history.loadMore() : undefined}
          failed={failedMap}
          optimistic={optimisticMap}
          onRetry={send.retry}
          onDiscard={send.discard}
          fileUrl={(id) => api.fileUrl(id)}
        />
      )}
      <Composer
        theme={theme}
        draftKey={`draft:${current ?? "_"}`}
        onSend={send.send}
        onPickFiles={onPickFiles}
        pendingAttachments={pending}
        onClearAttachments={() => { setPending([]); setProgress({}); }}
        attachmentsSlot={
          pending.length > 0 ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                padding: "4px 0",
              }}
            >
              {pending.map((a) => (
                <AttachmentTile
                  key={a.file_id}
                  att={a}
                  theme={theme}
                  fileUrl={(id) => api.fileUrl(id)}
                  progress={progress[a.name ?? a.file_id]}
                  onRemove={() => setPending((prev) => prev.filter((x) => x.file_id !== a.file_id))}
                />
              ))}
            </div>
          ) : null
        }
      />
    </div>
  );
}

function EmptyState({ theme, hasWorkspace }: { theme: ReturnType<typeof useChatTheme>; hasWorkspace: boolean }) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        padding: 24,
        color: theme.textMuted,
        textAlign: "center",
      }}
    >
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: "50%",
          background: theme.bg2,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div style={{ fontSize: 14, color: theme.text, fontWeight: 500 }}>
        {hasWorkspace ? "Чат пуст" : "Нет активного workspace"}
      </div>
      <div style={{ fontSize: 12, maxWidth: 260, lineHeight: 1.45 }}>
        {hasWorkspace
          ? "Напиши Claude или дождись событий из активной сессии."
          : "Запусти Claude с подключенным каналом — он появится в селекторе."}
      </div>
    </div>
  );
}
