import { useEffect, useState } from "react";
import type { ApprovalPrompt } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useApprovals(api: ApiClient, live: LiveClient): {
  pending: ApprovalPrompt[];
  decide: (id: string, decision: "allow" | "deny") => Promise<void>;
} {
  const [pending, setPending] = useState<ApprovalPrompt[]>([]);

  useEffect(() => {
    api.pendingApprovals().then(setPending).catch(() => {});
  }, [api]);

  useEffect(() => {
    return live.onMessage((m) => {
      const ev = m as { type?: string };
      if (ev.type === "approval.pending") {
        const a = (m as { approval: ApprovalPrompt }).approval;
        setPending((prev) => prev.some((p) => p.id === a.id) ? prev : [...prev, a]);
      } else if (ev.type === "approval.resolved") {
        const id = (m as { id: string }).id;
        setPending((prev) => prev.filter((p) => p.id !== id));
      }
    });
  }, [live]);

  const decide = async (id: string, decision: "allow" | "deny") => {
    await api.decideApproval(id, decision);
    setPending((prev) => prev.filter((p) => p.id !== id));
  };

  return { pending, decide };
}
