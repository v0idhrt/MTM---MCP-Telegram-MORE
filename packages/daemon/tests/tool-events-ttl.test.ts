import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ToolEventsRepo } from "../src/db/tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { runToolEventsCleanup } from "../src/db/tool-events-cleanup";

test("runToolEventsCleanup deletes events older than TTL, keeps agent_sessions", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const tools = new ToolEventsRepo(db);
  const sessions = new AgentSessionsRepo(db);

  sessions.upsert({ workspaceId: "ws", sessionId: "s", agent: "s" });
  db.run(
    `INSERT INTO tool_events (workspace_id, agent, tool_name, phase, is_important, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ["ws", "s", "Bash", "done", 1, 1000],
  );
  tools.insert({ workspaceId: "ws", agent: "s", toolName: "Edit", phase: "done", isImportant: true });

  const ttlDays = 7;
  const deleted = runToolEventsCleanup(db, ttlDays);
  expect(deleted).toBe(1);
  expect(sessions.getBySessionId("ws", "s")).not.toBeNull();
});
