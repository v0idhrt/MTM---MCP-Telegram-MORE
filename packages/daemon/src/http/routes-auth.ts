import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { validateInitData } from "../auth/init-data";
import type { JwtService } from "../auth/jwt";
import { AllowlistRepo } from "../db/allowlist";

interface Deps {
  db: Database;
  jwt: JwtService;
  botToken: string;
}

export function authRoutes(deps: Deps): Hono {
  const r = new Hono();
  const allow = new AllowlistRepo(deps.db);

  r.post("/auth", async (c) => {
    const body = (await c.req.json()) as { init_data?: string };
    if (!body.init_data) return c.json({ error: "init_data missing" }, 400);
    const v = validateInitData(body.init_data, deps.botToken, 24 * 3600);
    if (!v.ok) return c.json({ error: v.reason }, 401);

    if (!allow.has(v.user.id)) return c.json({ error: "not in allowlist" }, 403);
    const role = allow.list().find((e) => e.tg_user_id === v.user.id)?.role ?? "user";
    const token = await deps.jwt.sign({ user_id: v.user.id, role });
    return c.json({
      token,
      expires_at: Date.now() + 15 * 60 * 1000,
      user: { id: v.user.id, username: v.user.username, role },
    });
  });

  return r;
}
