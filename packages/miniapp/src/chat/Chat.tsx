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

  const [pending, setPending] = useState<ChatAttachment[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});

  const onPickFiles = async (files: FileList) => {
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

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: theme.bg, color: theme.text }}>
      <div style={{ padding: "8px 12px", borderBottom: `1px solid ${theme.border}` }}>
        <WorkspaceSelector
          workspaces={workspaces}
          current={current}
          onChange={(id) => { setCurrent(id); api.setDefaultWorkspace(id); }}
        />
      </div>
      <LivePill event={livePillEvent} theme={theme} />
      {approvals.pending.map((p) => (
        <ApprovalCard
          key={p.id}
          prompt={p}
          theme={theme}
          onAllow={() => void approvals.decide(p.id, "allow")}
          onDeny={() => void approvals.decide(p.id, "deny")}
        />
      ))}
      <MessageFeed
        items={history.items}
        theme={theme}
        onLoadMore={history.hasMore ? () => void history.loadMore() : undefined}
        failed={failedMap}
        optimistic={optimisticMap}
        onRetry={send.retry}
        onDiscard={send.discard}
      />
      <Composer
        theme={theme}
        draftKey={`draft:${current ?? "_"}`}
        onSend={send.send}
        pendingAttachments={pending}
        onClearAttachments={() => { setPending([]); setProgress({}); }}
        slot={
          <>
            {pending.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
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
            )}
            <label style={{ alignSelf: "flex-start", color: theme.textMuted, fontSize: 18, cursor: "pointer" }}>
              ＋
              <input
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => { if (e.target.files) void onPickFiles(e.target.files); e.target.value = ""; }}
              />
            </label>
          </>
        }
      />
    </div>
  );
}
