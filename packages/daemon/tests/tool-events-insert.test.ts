import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ToolEventsRepo } from "../src/db/tool-events";

function setup(): { db: Database; repo: ToolEventsRepo } {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  return { db, repo: new ToolEventsRepo(db) };
}

test("insert stores agent_label and is_important", () => {
  const { repo } = setup();
  const row = repo.insert({
    workspaceId: "ws-1",
    agent: "a1b2c3d4",
    toolName: "Bash",
    phase: "start",
    agentLabel: "debugger",
    isImportant: true,
  });
  expect(row.agent_label).toBe("debugger");
  expect(row.is_important).toBe(1);
  expect(row.tool_name).toBe("Bash");
});

test("listByAgent returns events filtered by agent", () => {
  const { repo } = setup();
  repo.insert({ workspaceId: "ws-1", agent: "aaa", toolName: "Read", phase: "start", isImportant: false });
  repo.insert({ workspaceId: "ws-1", agent: "bbb", toolName: "Edit", phase: "start", isImportant: true });
  repo.insert({ workspaceId: "ws-1", agent: "aaa", toolName: "Bash", phase: "start", isImportant: true });
  const page = repo.listByAgent("ws-1", "aaa", null, 10);
  expect(page.items.length).toBe(2);
  expect(page.items.every((r) => r.agent === "aaa")).toBe(true);
});

test("deleteOlderThan removes rows before cutoff", () => {
  const { db, repo } = setup();
  db.run(
    `INSERT INTO tool_events (workspace_id, agent, tool_name, phase, is_important, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ["ws-1", "old", "Bash", "done", 1, 1000],
  );
  repo.insert({ workspaceId: "ws-1", agent: "new", toolName: "Bash", phase: "done", isImportant: true });
  const deleted = repo.deleteOlderThan(2000);
  expect(deleted).toBe(1);
  const remaining = repo.listByAgent("ws-1", "new", null, 10);
  expect(remaining.items.length).toBe(1);
});
