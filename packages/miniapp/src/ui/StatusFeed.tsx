import { forwardRef } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";
import { StatusFeedItem } from "./StatusFeedItem";

export interface StatusFeedProps {
  theme: ChatTheme;
  events: StatusEventRecord[];
  loading: boolean;
  onRetry?: () => void;
}

export const StatusFeed = forwardRef<VirtuosoHandle, StatusFeedProps>(
  function StatusFeed({ theme, events, loading, onRetry }, ref) {
    if (loading && events.length === 0) {
      return (
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: theme.textMuted,
            fontSize: 13,
          }}
        >
          Загрузка…
        </div>
      );
    }
    if (events.length === 0) {
      return (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            color: theme.textMuted,
            fontSize: 13,
            padding: "40px 20px",
            textAlign: "center",
          }}
        >
          <div>
            Пока пусто. Активность появится, когда Claude что-то сделает в этом
            воркспейсе.
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: "6px 14px",
                borderRadius: 9999,
                border: `1px solid ${theme.border}`,
                background: "transparent",
                color: theme.text,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Обновить
            </button>
          )}
        </div>
      );
    }
    return (
      <Virtuoso
        ref={ref}
        style={{ flex: 1, minHeight: 0 }}
        data={events}
        itemContent={(_idx, event) => (
          <StatusFeedItem theme={theme} event={event} />
        )}
      />
    );
  },
);
