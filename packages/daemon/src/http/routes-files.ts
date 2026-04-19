import { Hono } from "hono";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import type { JwtService } from "../auth/jwt";
import type { UploadsService } from "../uploads";
import { jwtAuth } from "./middleware";

export interface FilesRoutesDeps {
  jwt: JwtService;
  svc: UploadsService;
}

export function filesRoutes(deps: FilesRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.get("/files/:id", async (c) => {
    const id = c.req.param("id");
    const meta = deps.svc.meta(id);
    const path = deps.svc.pathOf(id);
    if (!meta || !path) return c.json({ error: "not found" }, 404);
    const s = await stat(path);
    const stream = Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>;
    return new Response(stream, {
      headers: {
        "content-type": meta.mime ?? "application/octet-stream",
        "content-length": String(s.size),
        ...(meta.name ? { "content-disposition": `inline; filename="${meta.name}"` } : {}),
      },
    });
  });

  return r;
}
