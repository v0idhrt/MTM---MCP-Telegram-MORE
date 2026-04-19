import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { WsHub } from "../src/ws/hub";
import { toolEventsRoutes } from "../src/http/routes-tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { ToolEventsRepo } from "../src/db/tool-events";
import { StatusEventsRepo } from "../src/db/status-events";

function setup(hookToken: string | null = "secret") {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "proj", projectPath: "/p", sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route(
    "/api",
    toolEventsRoutes({
      db, jwt, hub, hookToken,
      tools: new ToolEventsRepo(db),
      sessions: new AgentSessionsRepo(db),
      statusEvents: new StatusEventsRepo(db),
    }),
  );
  return { db, app, hub };
}

async function post(app: Hono, body: unknown, token = "secret") {
  return app.request("/api/hook/tool-events", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-mcp-tg-hook-token": token,
    },
    body: JSON.stringify(body),
  });
}

test("401 without hook token", async () => {
  const { app } = setup();
  const res = await post(app, { event: "PreToolUse" }, "wrong");
  expect(res.status).toBe(401);
});

test("404 for unknown workspace_slug", async () => {
  const { app } = setup();
  const res = await post(app, {
    event: "PreToolUse",
    workspace_slug: "nope",
    session_id: "s",
    tool_name: "Bash",
    tool_use_id: "t1",
    tool_input: { command: "ls" },
  });
  expect(res.status).toBe(404);
});

test("PreToolUse inserts tool_events(phase:start) and upserts agent_session", async () => {
  const { app, db } = setup();
  const res = await post(app, {
    event: "PreToolUse",
    workspace_slug: "ws-1",
    session_id: "sess_abcdef12",
    parent_session_id: "sess_root",
    agent_label: "debugger",
    tool_name: "Bash",
    tool_use_id: "t1",
    tool_input: { command: "pytest" },
  });
  expect(res.status).toBe(204);
  const events = db.query("SELECT * FROM tool_events").all() as any[];
  expect(events.length).toBe(1);
  expect(events[0].phase).toBe("start");
  expect(events[0].agent).toBe("abcdef12");
  expect(events[0].agent_label).toBe("debugger");
  const sessions = db.query("SELECT * FROM agent_sessions").all() as any[];
  expect(sessions.length).toBe(1);
});

test("PostToolUse success → phase:done + status_events(kind:tool) for important tool", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Edit", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
  });
  const res = await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Edit", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
    tool_response: { output: "ok" }, duration_ms: 42,
  });
  expect(res.status).toBe(204);
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events.map((e) => e.phase)).toEqual(["start", "done"]);
  expect(events[1].duration_ms).toBe(42);
  const statusEvents = db.query("SELECT * FROM status_events").all() as any[];
  expect(statusEvents.length).toBeGreaterThanOrEqual(1);
  expect(statusEvents[0].tags_json).toContain("kind:tool");
});

test("PostToolUse with tool_response.error writes phase:error", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "false" },
  });
  await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "false" },
    tool_response: { error: "non-zero exit" },
  });
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events[1].phase).toBe("error");
  expect(events[1].detail).toContain("non-zero exit");
});

test("unimportant tool does NOT emit status_events", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
  });
  await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
    tool_response: { output: "..." },
  });
  const statusEvents = db.query("SELECT * FROM status_events").all() as any[];
  expect(statusEvents.length).toBe(0);
  const toolEvents = db.query("SELECT * FROM tool_events").all() as any[];
  expect(toolEvents.length).toBe(2);
});

test("SubagentStop marks session finished", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "ls" },
  });
  const res = await post(app, {
    event: "SubagentStop", workspace_slug: "ws-1", session_id: "s",
    stop_reason: "success", total_tool_calls: 12,
  });
  expect(res.status).toBe(204);
  const rows = db.query("SELECT finished_at, stop_reason, total_tool_calls FROM agent_sessions").all() as any[];
  expect(rows[0].finished_at).toBeGreaterThan(0);
  expect(rows[0].stop_reason).toBe("success");
  expect(rows[0].total_tool_calls).toBe(12);
});

test("absent parent_session_id → parent_agent = 'main'", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "ls" },
  });
  const row = db.query("SELECT parent_agent FROM tool_events").get() as any;
  expect(row.parent_agent).toBe("main");
});

test("route disabled when hookToken is null", async () => {
  const { app } = setup(null);
  const res = await post(app, { event: "PreToolUse", workspace_slug: "ws-1" }, "anything");
  expect(res.status).toBe(404);
});

test("unknown event kind returns 400", async () => {
  const { app } = setup();
  const res = await post(app, {
    event: "ProgressToolUse",
    workspace_slug: "ws-1",
    session_id: "s",
    tool_name: "Bash",
    tool_use_id: "t1",
    tool_input: { command: "ls" },
  });
  expect(res.status).toBe(400);
});
