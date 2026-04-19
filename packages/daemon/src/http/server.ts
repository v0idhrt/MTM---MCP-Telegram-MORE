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
import { approvalsRoutes } from "./routes-approvals";
import { miniApprovalsRoutes } from "./routes-approvals-mini";
import { chatRoutes } from "./routes-chat";
import { uploadsRoutes } from "./routes-uploads";
import { filesRoutes } from "./routes-files";
import { statusSummaryRoutes } from "./routes-status-summary";
import { tasksRoutes } from "./routes-tasks";
import { toolEventsRoutes } from "./routes-tool-events";
import { MessagesRepo } from "../db/messages";
import { ToolEventsRepo } from "../db/tool-events";
import { StatusEventsRepo } from "../db/status-events";
import { AgentSessionsRepo } from "../db/agent-sessions";
import type { TasksRepo } from "../db/tasks";
import type { WsHub } from "../ws/hub";
import type { ChatDispatcher } from "../chat/dispatcher";
import type { UploadsService } from "../uploads";
import type { ApprovalsService } from "../approvals";
import type { ToolAllowlistRepo } from "../db/tool-allowlist";

export interface HttpAppDeps {
  db: Database;
  jwt: JwtService;
  botToken: string;
  miniappDir: string;
  pairing: PairingService;
  allow: AllowlistRepo;
  cfg: ConfigRepo;
  adminToken: string;
  approvals?: ApprovalsService;
  toolAllow?: ToolAllowlistRepo;
  miniApprovals?: import("./routes-approvals-mini").MiniApprovalsDeps;
  dispatcher: ChatDispatcher;
  sendToWorkspace: (
    workspaceId: string,
    payload: import("@mcp-tg/shared").InboundMessage,
  ) => Promise<boolean>;
  uploads: UploadsService;
  tunnelState: { url: string | null; startedAt: number | null };
  tasks: TasksRepo;
  hub: WsHub;
  hookToken: string | null;
}

export function buildHttpApp(deps: HttpAppDeps): Hono {
  const app = new Hono();
  app.route("/api", authRoutes({ db: deps.db, jwt: deps.jwt, botToken: deps.botToken }));
  app.route(
    "/api",
    tasksRoutes({
      db: deps.db,
      jwt: deps.jwt,
      tasks: deps.tasks,
      hub: deps.hub,
      hookToken: deps.hookToken,
      statusEvents: new StatusEventsRepo(deps.db),
    }),
  );
  app.route(
    "/api",
    toolEventsRoutes({
      db: deps.db,
      jwt: deps.jwt,
      hub: deps.hub,
      hookToken: deps.hookToken,
      tools: new ToolEventsRepo(deps.db),
      sessions: new AgentSessionsRepo(deps.db),
      statusEvents: new StatusEventsRepo(deps.db),
    }),
  );
  app.route("/api", workspacesRoutes(deps.db, deps.jwt));
  app.route(
    "/api",
    statusSummaryRoutes({
      db: deps.db,
      jwt: deps.jwt,
      tunnelState: deps.tunnelState,
    }),
  );
  app.route("/api", chatRoutes({
    db: deps.db,
    jwt: deps.jwt,
    messages: new MessagesRepo(deps.db),
    toolEvents: new ToolEventsRepo(deps.db),
    dispatcher: deps.dispatcher,
    sendToWorkspace: deps.sendToWorkspace,
    uploads: deps.uploads,
  }));
  app.route("/api", uploadsRoutes({ jwt: deps.jwt, svc: deps.uploads }));
  app.route("/api", filesRoutes({ jwt: deps.jwt, svc: deps.uploads }));
  app.route(
    "/admin",
    adminRoutes({
      pairing: deps.pairing,
      allow: deps.allow,
      cfg: deps.cfg,
      token: deps.adminToken,
    }),
  );
  if (deps.approvals && deps.toolAllow) {
    app.route(
      "/approval",
      approvalsRoutes({
        service: deps.approvals,
        allow: deps.toolAllow,
        adminToken: deps.adminToken,
      }),
    );
  }
  if (deps.miniApprovals) app.route("/api", miniApprovalsRoutes(deps.miniApprovals));
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/*", serveStatic({ root: deps.miniappDir }));
  return app;
}
