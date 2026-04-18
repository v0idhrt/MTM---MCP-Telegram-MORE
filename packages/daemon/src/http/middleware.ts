import type { MiddlewareHandler } from "hono";
import type { JwtService } from "../auth/jwt";

export function jwtAuth(jwt: JwtService): MiddlewareHandler {
  return async (c, next) => {
    const auth = c.req.header("authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    if (!token) return c.json({ error: "no token" }, 401);
    const claims = await jwt.verify(token);
    if (!claims) return c.json({ error: "invalid token" }, 401);
    c.set("claims", claims);
    await next();
  };
}
