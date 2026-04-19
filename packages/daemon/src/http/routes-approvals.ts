import { Hono } from "hono";
import type { ApprovalsService } from "../approvals";
import type { ToolAllowlistRepo } from "../db/tool-allowlist";

export interface ApprovalsRoutesDeps {
  service: ApprovalsService;
  allow: ToolAllowlistRepo;
  adminToken: string;
}

export function approvalsRoutes(deps: ApprovalsRoutesDeps): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const auth = c.req.header("authorization") ?? "";
    const expected = `Bearer ${deps.adminToken}`;
    if (auth !== expected) return c.json({ error: "unauthorized" }, 401);
    await next();
  });

  app.post("/request", async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | {
          tool_name?: string;
          tool_input?: unknown;
          session_id?: string;
          cwd?: string;
          timeout_ms?: number;
        }
      | null;
    if (!body || !body.tool_name) return c.json({ error: "tool_name required" }, 400);
    const r = await deps.service.request({
      tool_name: body.tool_name,
      tool_input: body.tool_input ?? {},
      session_id: body.session_id,
      cwd: body.cwd,
      timeout_ms: body.timeout_ms,
    });
    return c.json(r);
  });

  app.get("/allowlist", (c) => c.json({ entries: deps.allow.list() }));

  app.delete("/allowlist/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isFinite(id)) return c.json({ error: "bad id" }, 400);
    deps.allow.remove(id);
    return c.json({ ok: true });
  });

  app.post("/allowlist", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      tool_pattern?: string;
      input_pattern?: string | null;
      decision?: "allow" | "deny";
    } | null;
    if (!body?.tool_pattern || !body.decision) {
      return c.json({ error: "tool_pattern and decision required" }, 400);
    }
    deps.allow.add(body.tool_pattern, body.input_pattern ?? null, body.decision);
    return c.json({ ok: true });
  });

  app.get("/enabled", (c) => c.json({ enabled: deps.service.enabled() }));
  app.post("/enabled", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { enabled?: boolean } | null;
    if (typeof body?.enabled !== "boolean") return c.json({ error: "enabled required" }, 400);
    deps.service.setEnabled(body.enabled);
    return c.json({ ok: true });
  });

  return app;
}
