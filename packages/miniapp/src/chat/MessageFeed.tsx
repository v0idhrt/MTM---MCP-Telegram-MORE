import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useRef, useEffect } from "react";
import type { FeedItem } from "./hooks/useChatHistory";
import type { ChatTheme } from "./lib/theme";
import { MessageBubble } from "./MessageBubble";
import { ToolChip } from "./ToolChip";

export interface MessageFeedProps {
  items: FeedItem[];
  theme: ChatTheme;
  onLoadMore?: () => void;
  onToolClick?: (toolEventId: number) => void;
  failed: Map<string, "failed">;
  optimistic: Map<string, "sending">;
  onRetry: (correlationId: string) => void;
  onDiscard: (correlationId: string) => void;
  fileUrl: (id: string) => string;
}

export function MessageFeed(props: MessageFeedProps) {
  const ref = useRef<VirtuosoHandle>(null);
  const lastIdx = useRef(props.items.length - 1);
  useEffect(() => {
    if (props.items.length > lastIdx.current) {
      ref.current?.scrollToIndex({ index: props.items.length - 1, behavior: "auto" });
    }
    lastIdx.current = props.items.length;
  }, [props.items.length]);

  return (
    <Virtuoso
      ref={ref}
      style={{ flex: 1, background: props.theme.bg }}
      data={props.items}
      startReached={() => props.onLoadMore?.()}
      itemContent={(_, it) => {
        if (it.kind === "tool") {
          return (
            <div style={{ padding: "2px 10px" }}>
              <ToolChip tool={it.data} theme={props.theme} onClick={() => props.onToolClick?.(it.data.id)} />
            </div>
          );
        }
        const corr = it.data.correlation_id;
        const status = corr
          ? (props.failed.get(corr) ?? props.optimistic.get(corr) ?? "ok")
          : "ok";
        return (
          <div style={{ padding: "2px 10px" }}>
            <MessageBubble
              msg={it.data}
              theme={props.theme}
              status={status === "ok" ? undefined : status}
              onRetry={corr ? () => props.onRetry(corr) : undefined}
              onDiscard={corr ? () => props.onDiscard(corr) : undefined}
              fileUrl={props.fileUrl}
            />
          </div>
        );
      }}
    />
  );
}
