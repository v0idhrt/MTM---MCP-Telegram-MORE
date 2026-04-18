import type {
  AuthResponse,
  WorkspaceStatusResponse,
  WorkspaceSummary,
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
