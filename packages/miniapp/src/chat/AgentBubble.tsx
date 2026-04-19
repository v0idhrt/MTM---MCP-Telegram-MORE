import { useMemo, useState } from "react";
import type { AgentSession } from "@mcp-tg/shared";
import { useAgentTools } from "./hooks/useAgentTools";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import type { ChatTheme } from "../lib/theme";
import { ToolChip } from "./ToolChip";

export interface AgentBubbleProps {
  session: AgentSession;
  api: ApiClient;
  live: LiveClient;
  workspaceId: string;
  theme: ChatTheme;
}

export function AgentBubble({ session, api, live, workspaceId, theme }: AgentBubbleProps) {
  const isActive = session.finished_at == null;
  const [expanded, setExpanded] = useState(isActive);
  const [showUnimportant, setShowUnimportant] = useState(false);
  const { events } = useAgentTools(
    api, live,
    expanded ? workspaceId : null,
    expanded ? session.agent : null,
  );

  const { important, unimportant } = useMemo(() => {
    const i: typeof events = [];
    const u: typeof events = [];
    for (const e of events) (e.is_important ? i : u).push(e);
    return { important: i, unimportant: u };
  }, [events]);

  const label = session.agent_label ?? "agent";
  const status = isActive
    ? "running"
    : session.stop_reason === "success" ? "✓" : session.stop_reason === "error" ? "✗" : "…";
  const duration = session.finished_at
    ? ((session.finished_at - session.started_at) / 1000).toFixed(1) + "s"
    : "";

  return (
    <div style={{
      border: `1px solid ${theme.border}`,
      borderRadius: 10,
      margin: "6px 0",
      background: theme.bg2,
      overflow: "hidden",
    }}>
      <div
        data-testid="agent-bubble-header"
        onClick={() => setExpanded((e) => !e)}
        style={{
          padding: "8px 10px",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 12,
          color: theme.text,
        }}
      >
        <span>{expanded ? "▾" : "▸"}</span>
        <strong>{label}#{session.agent}</strong>
        <span>{status}</span>
        <span style={{ marginLeft: "auto", opacity: 0.7 }}>
          {session.total_tool_calls} tools{duration ? " · " + duration : ""}
        </span>
      </div>
      {expanded && (
        <div style={{
          padding: "6px 10px",
          borderTop: `1px solid ${theme.border}`,
          display: "flex", flexDirection: "column", gap: 4,
        }}>
          {important.map((e) => (
            <ToolChip
              key={e.id}
              tool={{
                agent: e.agent,
                agent_label: e.agent_label,
                tool_name: e.tool_name,
                args_summary: e.args_summary,
                phase: e.phase,
                duration_ms: e.duration_ms,
              }}
              theme={theme}
            />
          ))}
          {unimportant.length > 0 && (
            <>
              <button
                data-testid="agent-bubble-toggle-unimportant"
                onClick={() => setShowUnimportant((s) => !s)}
                style={{
                  alignSelf: "flex-start",
                  background: "transparent",
                  border: `1px dashed ${theme.border}`,
                  color: theme.textMuted,
                  fontSize: 11,
                  padding: "3px 8px",
                  cursor: "pointer",
                  borderRadius: 6,
                }}
              >
                {showUnimportant ? "hide" : `show ${unimportant.length} more`}
              </button>
              {showUnimportant && unimportant.map((e) => (
                <ToolChip
                  key={e.id}
                  tool={{
                    agent: e.agent,
                    agent_label: e.agent_label,
                    tool_name: e.tool_name,
                    args_summary: e.args_summary,
                    phase: e.phase,
                    duration_ms: e.duration_ms,
                  }}
                  theme={theme}
                />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
