import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { Task } from "@mcp-tg/shared";
import type { JwtService } from "../auth/jwt";
import { WorkspacesRepo } from "../db/workspaces";
import { TasksRepo } from "../db/tasks";
import { StatusEventsRepo } from "../db/status-events";
import type { WsHub } from "../ws/hub";
import { jwtAuth, hookTokenAuth } from "./middleware";
import { emitAutoStatus } from "../status-emit";

export interface TasksRoutesDeps {
  db: Database;
  jwt: JwtService;
  tasks: TasksRepo;
  hub: WsHub;
  hookToken: string | null;
  statusEvents: StatusEventsRepo;
}

export function tasksRoutes(deps: TasksRoutesDeps): Hono {
  const app = new Hono();
  const workspaces = new WorkspacesRepo(deps.db);

  app.get("/workspaces/:id/tasks", jwtAuth(deps.jwt), (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const snapshot = deps.tasks.getLatest(id);
    return c.json({ snapshot });
  });

  if (deps.hookToken) {
    app.post("/hook/tasks", hookTokenAuth(deps.hookToken), async (c) => {
      let body: { workspace_slug?: string; tasks?: Task[] };
      try {
        body = (await c.req.json()) as { workspace_slug?: string; tasks?: Task[] };
      } catch {
        return c.json({ error: "bad request" }, 400);
      }
      if (!body.workspace_slug || !Array.isArray(body.tasks)) {
        return c.json({ error: "bad request" }, 400);
      }
      const ws = workspaces.getById(body.workspace_slug);
      if (!ws) return c.json({ error: "not found" }, 404);
      const snapshot = deps.tasks.upsert(ws.id, body.tasks);
      deps.hub.broadcastTasks(ws.id, snapshot);
      emitAutoStatus(deps.statusEvents, deps.hub, ws.id, {
        kind: "system",
        phase: "done",
        title: "Tasks synced",
        detail: `${snapshot.tasks.length} задач`,
      });
      return c.json({ ok: true, updated_at: snapshot.updated_at });
    });
  } else {
    // Hook token disabled: return 404 here so sibling sub-apps' JWT middleware
    // (mounted on the same /api prefix) does not respond with 401.
    app.post("/hook/tasks", (c) => c.json({ error: "not found" }, 404));
  }

  return app;
}
