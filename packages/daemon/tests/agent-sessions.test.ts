import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { AgentSessionsRepo } from "../src/db/agent-sessions";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  return { db, repo: new AgentSessionsRepo(db) };
}

test("upsert creates new row on first call", () => {
  const { repo } = setup();
  const row = repo.upsert({
    workspaceId: "ws-1",
    sessionId: "sess_abc",
    agent: "sess_abc".slice(-8),
    parentAgent: "main",
    agentLabel: "debugger",
  });
  expect(row.session_id).toBe("sess_abc");
  expect(row.finished_at).toBeNull();
  expect(row.total_tool_calls).toBe(0);
});

test("upsert is idempotent on repeat — keeps started_at, does not reset counters", () => {
  const { repo } = setup();
  const first = repo.upsert({
    workspaceId: "ws-1", sessionId: "sess_abc", agent: "abc",
  });
  repo.incrementToolCalls("ws-1", "sess_abc");
  const second = repo.upsert({
    workspaceId: "ws-1", sessionId: "sess_abc", agent: "abc",
  });
  expect(second.started_at).toBe(first.started_at);
  expect(second.total_tool_calls).toBe(1);
});

test("incrementToolCalls bumps counter", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "s", agent: "s" });
  repo.incrementToolCalls("ws-1", "s");
  repo.incrementToolCalls("ws-1", "s");
  const row = repo.getBySessionId("ws-1", "s");
  expect(row?.total_tool_calls).toBe(2);
});

test("finish sets finished_at and stop_reason", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "s", agent: "s" });
  repo.finish("ws-1", "s", "success", 5);
  const row = repo.getBySessionId("ws-1", "s");
  expect(row?.finished_at).toBeGreaterThan(0);
  expect(row?.stop_reason).toBe("success");
  expect(row?.total_tool_calls).toBe(5);
});

test("listActive returns only finished_at IS NULL", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "active", agent: "a" });
  repo.upsert({ workspaceId: "ws-1", sessionId: "done", agent: "d" });
  repo.finish("ws-1", "done", "success", 0);
  const active = repo.listActive("ws-1");
  expect(active.map((r) => r.session_id)).toEqual(["active"]);
});
