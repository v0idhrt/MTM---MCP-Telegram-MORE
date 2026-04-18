import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { WorkspacesRepo } from "../db/workspaces";
import { StatusEventsRepo } from "../db/status-events";
import { ConfigRepo } from "../db/config";
import { jwtAuth } from "./middleware";
import type { JwtService } from "../auth/jwt";

export function workspacesRoutes(db: Database, jwt: JwtService): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(jwt));
  const ws = new WorkspacesRepo(db);
  const st = new StatusEventsRepo(db);
  const cfg = new ConfigRepo(db);

  r.get("/workspaces", (c) => {
    const defId = cfg.get("default_workspace");
    return c.json(ws.list(defId));
  });

  r.get("/workspaces/:id/status", (c) => {
    const id = c.req.param("id");
    const defId = cfg.get("default_workspace");
    const workspace = ws.getById(id);
    if (!workspace) return c.json({ error: "not found" }, 404);
    const events = st.listRecent(id, 100);
    return c.json({
      workspace: { ...workspace, is_default: defId === id },
      events,
    });
  });

  r.post("/workspaces/:id/default", (c) => {
    const id = c.req.param("id");
    if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
    cfg.set("default_workspace", id);
    return c.json({ ok: true });
  });

  return r;
}
