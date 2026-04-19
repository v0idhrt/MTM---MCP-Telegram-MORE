import type { MiddlewareHandler } from "hono";
import type { JwtService } from "../auth/jwt";

export function jwtAuth(jwt: JwtService): MiddlewareHandler {
  return async (c, next) => {
    const auth = c.req.header("authorization");
    const headerToken = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    const queryToken = c.req.query("token");
    const token = headerToken ?? queryToken ?? null;
    if (!token) return c.json({ error: "no token" }, 401);
    const claims = await jwt.verify(token);
    if (!claims) return c.json({ error: "invalid token" }, 401);
    c.set("claims", claims);
    await next();
  };
}

export function hookTokenAuth(secret: string): MiddlewareHandler {
  return async (c, next) => {
    const provided = c.req.header("x-mcp-tg-hook-token");
    if (!provided || provided !== secret) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
    return;
  };
}
