import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { PairingService } from "../pairing";
import type { AllowlistRepo } from "../db/allowlist";
import type { ConfigRepo } from "../db/config";
import { authRoutes } from "./routes-auth";
import { workspacesRoutes } from "./routes-workspaces";
import { adminRoutes } from "./routes-admin";

export interface HttpAppDeps {
  db: Database;
  jwt: JwtService;
  botToken: string;
  miniappDir: string;
  pairing: PairingService;
  allow: AllowlistRepo;
  cfg: ConfigRepo;
  adminToken: string;
}

export function buildHttpApp(deps: HttpAppDeps): Hono {
  const app = new Hono();
  app.route("/api", authRoutes({ db: deps.db, jwt: deps.jwt, botToken: deps.botToken }));
  app.route("/api", workspacesRoutes(deps.db, deps.jwt));
  app.route(
    "/admin",
    adminRoutes({
      pairing: deps.pairing,
      allow: deps.allow,
      cfg: deps.cfg,
      token: deps.adminToken,
    }),
  );
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/*", serveStatic({ root: deps.miniappDir }));
  return app;
}
