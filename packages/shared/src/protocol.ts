import type { StatusEventInput, StatusEventRecord } from "./status";
import type { ChatWsEvent } from "./chat";
import type { ToolEvent, AgentStateSnapshot } from "./tool-events";

// ============================================================================
//  MCP-server ↔ daemon WebSocket
// ============================================================================

export interface McpHelloPayload {
  workspace_slug: string;
  session_token: string;
  project_path: string;
  name_hint: string;          // basename для UX
  version: string;            // plugin version
}

// server → daemon
export type McpToDaemonMsg =
  | { type: "hello"; payload: McpHelloPayload }
  | { type: "status"; payload: StatusEventInput }
  | { type: "reply"; payload: ReplyRequest; request_id: string }
  | { type: "edit_message"; payload: EditMessageRequest; request_id: string }
  | { type: "react"; payload: ReactRequest; request_id: string }
  | { type: "download_attachment"; payload: DownloadRequest; request_id: string }
  | { type: "screenshot"; payload: ScreenshotRequest; request_id: string }
  | { type: "list_monitors"; payload: ListMonitorsRequest; request_id: string };

// daemon → server
export type DaemonToMcpMsg =
  | { type: "hello_ack"; workspace_id: string }
  | { type: "inbound"; payload: InboundMessage }
  | { type: "tool_result"; request_id: string; ok: true; data: unknown }
  | { type: "tool_result"; request_id: string; ok: false; error: string }
  | { type: "shutdown"; reason: string };

export interface ReplyRequest {
  chat_id: string;
  text: string;
  reply_to?: number;
  files?: string[];           // absolute paths
  agent?: string;
}
export interface ReplyResult {
  message_ids: number[];
}

export interface EditMessageRequest {
  chat_id: string;
  message_id: number;
  text: string;
  agent?: string;
}

export interface ReactRequest {
  chat_id: string;
  message_id: number;
  emoji: string;
  agent?: string;
}

export interface DownloadRequest {
  file_id: string;
}
export interface DownloadResult {
  path: string;                // local absolute path
  mime_type?: string;
  size_bytes?: number;
}

export interface ScreenshotRequest {
  agent?: string;
  monitor?: string;            // opaque id from list_monitors; omit = capture all monitors combined
}
export interface ScreenshotResult {
  path: string;                // local absolute PNG path
  size_bytes: number;
  platform: "linux" | "darwin" | "win32";
}

export interface ListMonitorsRequest {
  agent?: string;
}
export interface Monitor {
  id: string;                  // platform-native identifier; pass to screenshot.monitor
  name: string;                // human-friendly label
  width: number;
  height: number;
  primary: boolean;
}
export interface ListMonitorsResult {
  monitors: Monitor[];
}

export interface InboundAttachment {
  file_id: string;
  path: string;       // server-resolved local path
  mime?: string;
  size: number;
  name?: string;
}

export interface InboundMessage {
  chat_id: string;
  message_id: number;
  user_id: number;
  username?: string;
  text?: string;
  ts: number;
  image_path?: string;         // если photo уже скачана
  attachment_file_id?: string; // для download_attachment
  attachments?: InboundAttachment[]; // miniapp uploads
  reply_to?: number;
}

// ============================================================================
//  MiniApp ↔ daemon HTTP + WS
// ============================================================================

export interface AuthResponse {
  token: string;               // JWT
  expires_at: number;          // epoch ms
  user: { id: number; username?: string; role: "owner" | "user" };
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  project_path: string;
  online: boolean;
  last_seen_at: number;
  is_default: boolean;
}

export interface WorkspaceStatusResponse {
  workspace: WorkspaceSummary;
  events: StatusEventRecord[];  // последние N, default 100
}

// WS messages daemon → miniapp
export type DaemonToMiniMsg =
  | { type: "status_event"; workspace_id: string; event: StatusEventRecord }
  | { type: "workspace_update"; workspace: WorkspaceSummary }
  | { type: "tunnel_url_changed"; url: string }
  | { type: "tasks_update"; workspace_id: string; snapshot: TaskSnapshot }
  | { type: "tool_event"; workspace_id: string; event: ToolEvent }
  | { type: "agent_state"; snapshot: AgentStateSnapshot }
  | ChatWsEvent;

export type MiniToDaemonMsg =
  | { type: "subscribe_tools"; agent: string }
  | { type: "unsubscribe_tools"; agent: string };

export interface StatusSummary {
  approvals_pending: number;
  mcp_online: boolean;
  mcp_last_seen: number | null;       // epoch ms
  tunnel_provider: string | null;
  tunnel_url: string | null;
  tunnel_started_at: number | null;   // epoch ms, best-effort (in-memory at daemon)
  last_event_at: number | null;
  tools_24h: number;
}

export type TaskStatus = "pending" | "in_progress" | "completed";

export interface Task {
  id: string;
  subject: string;
  status: TaskStatus;
}

export interface TaskSnapshot {
  workspace_id: string;
  tasks: Task[];
  updated_at: number;
}
