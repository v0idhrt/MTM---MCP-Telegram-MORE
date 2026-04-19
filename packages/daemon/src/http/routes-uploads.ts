import { Hono } from "hono";
import type { JwtService } from "../auth/jwt";
import type { UploadsService } from "../uploads";
import { jwtAuth } from "./middleware";

export interface UploadsRoutesDeps {
  jwt: JwtService;
  svc: UploadsService;
}

export function uploadsRoutes(deps: UploadsRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.post("/uploads", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return c.json({ error: "file required" }, 400);
    try {
      const meta = await deps.svc.store(file, { origin: "miniapp" });
      return c.json(meta);
    } catch (e) {
      return c.json({ error: String(e) }, 413);
    }
  });

  return r;
}
