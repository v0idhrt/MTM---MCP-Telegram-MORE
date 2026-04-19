import { useCallback, useState } from "react";
import type { ApiClient } from "../../lib/api";
import type { ChatAttachment, ChatMessage } from "@mcp-tg/shared";

export interface UseChatSendArgs {
  api: ApiClient;
  workspaceId: string | null;
  applyOptimistic: (m: ChatMessage) => void;
  replaceOptimistic: (correlationId: string, real: ChatMessage) => void;
  removeOptimistic: (correlationId: string) => void;
}

export interface FailedSend {
  correlation_id: string;
  text: string;
  attachments: ChatAttachment[];
  error: string;
}

export function useChatSend(args: UseChatSendArgs) {
  const [failed, setFailed] = useState<FailedSend[]>([]);

  const send = useCallback(async (text: string, attachments: ChatAttachment[]): Promise<boolean> => {
    if (!args.workspaceId) return false;
    const correlation_id = uuid();
    const tmpMsg: ChatMessage = {
      id: -nowSeq(),
      workspace_id: args.workspaceId,
      direction: "inbound",
      text: text || null,
      agent: null,
      ts: Date.now(),
      source: "miniapp",
      correlation_id,
      attachments,
    };
    args.applyOptimistic(tmpMsg);
    try {
      const r = await args.api.sendMessage(args.workspaceId, { text, attachments, correlation_id });
      args.replaceOptimistic(correlation_id, { ...tmpMsg, id: r.id, ts: r.ts });
      return true;
    } catch (e) {
      setFailed((prev) => [...prev, { correlation_id, text, attachments, error: String(e) }]);
      return false;
    }
  }, [args]);

  const retry = useCallback(async (correlation_id: string) => {
    const item = failed.find((f) => f.correlation_id === correlation_id);
    if (!item) return;
    setFailed((prev) => prev.filter((f) => f.correlation_id !== correlation_id));
    args.removeOptimistic(correlation_id);
    await send(item.text, item.attachments);
  }, [failed, send, args]);

  const discard = useCallback((correlation_id: string) => {
    setFailed((prev) => prev.filter((f) => f.correlation_id !== correlation_id));
    args.removeOptimistic(correlation_id);
  }, [args]);

  return { send, retry, discard, failed };
}

function uuid(): string {
  return crypto.randomUUID();
}

let _seq = 0;
function nowSeq(): number {
  _seq += 1;
  return Date.now() * 1000 + _seq;
}
