export type ToolPhase = "start" | "progress" | "done" | "error";
export type HookEventKind = "PreToolUse" | "PostToolUse" | "SubagentStop";

export interface ToolEvent {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;                    // shortened session_id (8 chars)
  parent_agent: string | null;
  agent_label: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: ToolPhase;
  duration_ms: number | null;
  detail: string | null;
  is_important: boolean;
  created_at: number;
}

export interface AgentSession {
  id: number;
  workspace_id: string;
  session_id: string;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  started_at: number;
  finished_at: number | null;
  stop_reason: "success" | "error" | "interrupted" | null;
  total_tool_calls: number;
}

export interface ActiveAgentEntry {
  agent: string;
  agent_label: string | null;
  parent_agent: string | null;
  started_at: number;
  current_tool: {
    tool_name: string;
    args_summary: string | null;
    started_at: number;
  } | null;
}

export interface AgentStateSnapshot {
  workspace_id: string;
  active_sessions: ActiveAgentEntry[];
}

export interface HookEventPayload {
  event: HookEventKind;
  workspace_slug: string;
  session_id: string;
  parent_session_id?: string | null;
  agent_label?: string | null;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: unknown;
  tool_response?: { error?: string; output?: unknown } | null;
  duration_ms?: number;
  timestamp?: number;
  stop_reason?: "success" | "error" | "interrupted";
  total_tool_calls?: number;
}
