import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { WsHub } from "../src/ws/hub";
import { ToolEventsRepo } from "../src/db/tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { StatusEventsRepo } from "../src/db/status-events";
import { toolEventsRoutes } from "../src/http/routes-tool-events";

async function authorized(jwt: JwtService): Promise<string> {
  return jwt.sign({ user_id: 1, role: "user" });
}

async function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route("/api", toolEventsRoutes({
    db, jwt, hub: new WsHub(), hookToken: "secret",
    tools: new ToolEventsRepo(db),
    sessions: new AgentSessionsRepo(db),
    statusEvents: new StatusEventsRepo(db),
  }));
  const token = await authorized(jwt);
  return { app, token, db };
}

test("GET /agent-sessions requires JWT", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/agent-sessions");
  expect(res.status).toBe(401);
});

test("GET /agent-sessions?active=true returns only active", async () => {
  const { app, token, db } = await setup();
  const sessions = new AgentSessionsRepo(db);
  sessions.upsert({ workspaceId: "ws-1", sessionId: "a", agent: "aa" });
  sessions.upsert({ workspaceId: "ws-1", sessionId: "b", agent: "bb" });
  sessions.finish("ws-1", "b", "success", 0);

  const res = await app.request("/api/workspaces/ws-1/agent-sessions?active=true", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { sessions: Array<{ session_id: string }> };
  expect(json.sessions.map((s) => s.session_id)).toEqual(["a"]);
});

test("GET /tool-events?agent filters by agent", async () => {
  const { app, token, db } = await setup();
  const tools = new ToolEventsRepo(db);
  tools.insert({ workspaceId: "ws-1", agent: "aa", toolName: "Bash", phase: "start" });
  tools.insert({ workspaceId: "ws-1", agent: "bb", toolName: "Edit", phase: "start" });
  const res = await app.request("/api/workspaces/ws-1/tool-events?agent=aa", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { events: Array<{ agent: string }> };
  expect(json.events.length).toBe(1);
  expect(json.events[0].agent).toBe("aa");
});
