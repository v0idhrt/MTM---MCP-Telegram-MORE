import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { WorkspacesRepo } from "../db/workspaces";
import { ConfigRepo } from "../db/config";
import { jwtAuth } from "./middleware";
import type { JwtService } from "../auth/jwt";
import type { StatusSummary } from "@mcp-tg/shared";

const MCP_ONLINE_WINDOW_MS = 60_000;
const TOOLS_WINDOW_MS = 24 * 3600_000;

export interface StatusSummaryDeps {
  db: Database;
  jwt: JwtService;
  tunnelState: { url: string | null; startedAt: number | null };
}

export function statusSummaryRoutes(deps: StatusSummaryDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));
  const ws = new WorkspacesRepo(deps.db);
  const cfg = new ConfigRepo(deps.db);

  r.get("/workspaces/:id/status/summary", (c) => {
    const id = c.req.param("id");
    const workspace = ws.getById(id);
    if (!workspace) return c.json({ error: "not found" }, 404);

    const now = Date.now();
    const approvalsPending = (
      deps.db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM approvals WHERE decision IS NULL",
        )
        .get() ?? { n: 0 }
    ).n;
    const tools24h = (
      deps.db
        .query<{ n: number }, [string, number]>(
          "SELECT COUNT(*) AS n FROM status_events WHERE workspace_id = ? AND created_at >= ? AND tags_json LIKE '%\"kind:tool\"%'",
        )
        .get(id, now - TOOLS_WINDOW_MS) ?? { n: 0 }
    ).n;
    const lastEvent = deps.db
      .query<{ created_at: number }, [string]>(
        "SELECT created_at FROM status_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(id);

    const lastSeen = workspace.last_seen_at;
    const body: StatusSummary = {
      approvals_pending: approvalsPending,
      mcp_online:
        workspace.online &&
        lastSeen > 0 &&
        now - lastSeen <= MCP_ONLINE_WINDOW_MS,
      mcp_last_seen: lastSeen > 0 ? lastSeen : null,
      tunnel_provider: cfg.get("tunnel_provider") ?? null,
      tunnel_url: deps.tunnelState.url ?? cfg.get("tunnel_url") ?? null,
      tunnel_started_at: deps.tunnelState.startedAt,
      last_event_at: lastEvent?.created_at ?? null,
      tools_24h: tools24h,
    };
    return c.json(body);
  });

  return r;
}
