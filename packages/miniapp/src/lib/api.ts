import type {
  AuthResponse,
  WorkspaceStatusResponse,
  WorkspaceSummary,
  ChatPage,
  ChatAttachment,
  ApprovalPrompt,
  StatusSummary,
  TaskSnapshot,
  AgentSession,
  ToolEvent,
} from "@mcp-tg/shared";

export class ApiClient {
  private token: string | null = null;

  constructor(public baseUrl: string) {}

  setToken(t: string): void {
    this.token = t;
  }

  getToken(): string | null {
    return this.token;
  }

  async authenticate(initData: string): Promise<AuthResponse> {
    const r = await fetch(`${this.baseUrl}/api/auth`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ init_data: initData }),
    });
    if (!r.ok) throw new Error(`auth failed: ${r.status}`);
    const j = (await r.json()) as AuthResponse;
    this.setToken(j.token);
    return j;
  }

  async workspaces(): Promise<WorkspaceSummary[]> {
    const r = await fetch(`${this.baseUrl}/api/workspaces`, {
      headers: this.authHeader(),
    });
    if (!r.ok) throw new Error(`workspaces: ${r.status}`);
    return (await r.json()) as WorkspaceSummary[];
  }

  async status(id: string): Promise<WorkspaceStatusResponse> {
    const r = await fetch(`${this.baseUrl}/api/workspaces/${id}/status`, {
      headers: this.authHeader(),
    });
    if (!r.ok) throw new Error(`status: ${r.status}`);
    return (await r.json()) as WorkspaceStatusResponse;
  }

  async setDefaultWorkspace(id: string): Promise<void> {
    const r = await fetch(`${this.baseUrl}/api/workspaces/${id}/default`, {
      method: "POST",
      headers: this.authHeader(),
    });
    if (!r.ok) throw new Error(`setDefault: ${r.status}`);
  }

  private authHeader(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }
}

declare module "./api" {
  interface ApiClient {
    messagesPage(workspaceId: string, cursor: string | null, limit: number): Promise<ChatPage>;
    sendMessage(workspaceId: string, body: { text?: string; attachments?: ChatAttachment[]; correlation_id?: string }): Promise<{ id: number; ts: number }>;
    uploadFile(file: File, onProgress?: (loaded: number, total: number) => void): Promise<ChatAttachment>;
    pendingApprovals(): Promise<ApprovalPrompt[]>;
    decideApproval(id: string, decision: "allow" | "deny"): Promise<void>;
    fileUrl(fileId: string): string;
    statusSummary(workspaceId: string): Promise<StatusSummary>;
    getTasks(workspaceId: string): Promise<TaskSnapshot | null>;
    getAgentSessions(workspaceId: string, active?: boolean): Promise<AgentSession[]>;
    getToolEvents(workspaceId: string, agent: string, limit?: number, cursor?: string): Promise<{ events: ToolEvent[]; next_cursor: string | null }>;
  }
}

ApiClient.prototype.messagesPage = async function (workspaceId, cursor, limit) {
  const qs = new URLSearchParams();
  if (cursor) qs.set("cursor", cursor);
  qs.set("limit", String(limit));
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/messages?${qs}`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`messages: ${r.status}`);
  return (await r.json()) as ChatPage;
};

ApiClient.prototype.sendMessage = async function (workspaceId, body) {
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/send`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${this.getToken() ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`send: ${r.status}`);
  return (await r.json()) as { id: number; ts: number };
};

ApiClient.prototype.uploadFile = async function (file, onProgress) {
  return new Promise<ChatAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${this.baseUrl}/api/uploads`);
    xhr.setRequestHeader("authorization", `Bearer ${this.getToken() ?? ""}`);
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText) as ChatAttachment);
      } else reject(new Error(`upload ${xhr.status}: ${xhr.responseText}`));
    };
    xhr.onerror = () => reject(new Error("upload network error"));
    const fd = new FormData();
    fd.set("file", file);
    xhr.send(fd);
  });
};

ApiClient.prototype.pendingApprovals = async function () {
  const r = await fetch(`${this.baseUrl}/api/approvals`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`approvals: ${r.status}`);
  const j = (await r.json()) as { items: ApprovalPrompt[] };
  return j.items;
};

ApiClient.prototype.decideApproval = async function (id, decision) {
  const r = await fetch(`${this.baseUrl}/api/approvals/${id}/decide`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${this.getToken() ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ decision }),
  });
  if (!r.ok) throw new Error(`decide: ${r.status}`);
};

ApiClient.prototype.fileUrl = function (fileId) {
  return `${this.baseUrl}/api/files/${fileId}?token=${encodeURIComponent(this.getToken() ?? "")}`;
};

ApiClient.prototype.statusSummary = async function (workspaceId) {
  const r = await fetch(
    `${this.baseUrl}/api/workspaces/${workspaceId}/status/summary`,
    { headers: { authorization: `Bearer ${this.getToken() ?? ""}` } },
  );
  if (!r.ok) throw new Error(`summary: ${r.status}`);
  return (await r.json()) as StatusSummary;
};

ApiClient.prototype.getTasks = async function (workspaceId) {
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/tasks`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`tasks: ${r.status}`);
  const j = (await r.json()) as { snapshot: TaskSnapshot | null };
  return j.snapshot;
};

ApiClient.prototype.getAgentSessions = async function (workspaceId, active = true) {
  const r = await fetch(
    `${this.baseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/agent-sessions?active=${active}`,
    { headers: { authorization: `Bearer ${this.getToken() ?? ""}` } },
  );
  if (!r.ok) throw new Error(`agent-sessions: ${r.status}`);
  const j = (await r.json()) as { sessions: AgentSession[] };
  return j.sessions;
};

ApiClient.prototype.getToolEvents = async function (workspaceId, agent, limit = 50, cursor) {
  const q = new URLSearchParams({ agent, limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  const r = await fetch(
    `${this.baseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/tool-events?${q}`,
    { headers: { authorization: `Bearer ${this.getToken() ?? ""}` } },
  );
  if (!r.ok) throw new Error(`tool-events: ${r.status}`);
  return (await r.json()) as { events: ToolEvent[]; next_cursor: string | null };
};
