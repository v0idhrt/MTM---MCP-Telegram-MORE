import { Hono } from "hono";
import type { AllowlistRepo } from "../db/allowlist";
import type { ConfigRepo } from "../db/config";
import type { PairingService } from "../pairing";

export interface AdminRoutesDeps {
  pairing: PairingService;
  allow: AllowlistRepo;
  cfg: ConfigRepo;
  token: string;
}

const VALID_POLICIES = ["pairing", "allowlist", "open"] as const;

export function adminRoutes(deps: AdminRoutesDeps): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const h = c.req.header("authorization") ?? "";
    const m = h.match(/^Bearer\s+(.+)$/);
    if (!m || m[1] !== deps.token) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });

  app.post("/pair", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!code) return c.json({ error: "code required" }, 400);
    const r = deps.pairing.redeem(code);
    if (!r.ok) return c.json({ error: r.error }, 404);
    return c.json({ ok: true, userId: r.userId });
  });

  app.get("/allowlist", (c) => {
    return c.json({ items: deps.allow.list() });
  });

  app.delete("/allowlist/:userId", (c) => {
    const uid = parseInt(c.req.param("userId"), 10);
    if (!Number.isFinite(uid)) return c.json({ error: "bad userId" }, 400);
    deps.allow.remove(uid);
    return c.json({ ok: true });
  });

  app.get("/policy", (c) => {
    return c.json({ policy: deps.cfg.get("policy") ?? "pairing" });
  });

  app.post("/policy", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const policy = typeof body.policy === "string" ? body.policy : "";
    if (!VALID_POLICIES.includes(policy as (typeof VALID_POLICIES)[number])) {
      return c.json({ error: "policy must be pairing|allowlist|open" }, 400);
    }
    deps.cfg.set("policy", policy);
    return c.json({ ok: true, policy });
  });

  return app;
}
