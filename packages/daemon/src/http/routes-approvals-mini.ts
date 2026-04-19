import { Hono } from "hono";
import type { JwtService } from "../auth/jwt";
import { jwtAuth } from "./middleware";

export interface MiniApprovalsDeps {
  jwt: JwtService;
  decide: (id: string, decision: "allow" | "deny") => boolean;
  listPending: () => { id: string; tool_name: string }[];
}

export function miniApprovalsRoutes(deps: MiniApprovalsDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.get("/approvals", (c) => c.json({ items: deps.listPending() }));

  r.post("/approvals/:id/decide", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as { decision?: "allow" | "deny" } | null;
    if (body?.decision !== "allow" && body?.decision !== "deny") {
      return c.json({ error: "decision must be allow|deny" }, 400);
    }
    const ok = deps.decide(id, body.decision);
    if (!ok) return c.json({ error: "not pending" }, 404);
    return c.json({ ok: true });
  });

  return r;
}
