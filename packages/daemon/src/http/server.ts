import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import { authRoutes } from "./routes-auth";
import { workspacesRoutes } from "./routes-workspaces";

export interface HttpAppDeps {
  db: Database;
  jwt: JwtService;
  botToken: string;
  miniappDir: string;
}

export function buildHttpApp(deps: HttpAppDeps): Hono {
  const app = new Hono();
  app.route("/api", authRoutes({ db: deps.db, jwt: deps.jwt, botToken: deps.botToken }));
  app.route("/api", workspacesRoutes(deps.db, deps.jwt));
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/*", serveStatic({ root: deps.miniappDir }));
  return app;
}
