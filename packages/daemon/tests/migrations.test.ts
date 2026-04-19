import { describe, expect, it, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";

test("runMigrations applies all migrations and bumps schema_version to 5", () => {
  const db = new Database(":memory:");
  runMigrations(db);

  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("5");

  const tables = db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  expect(tables).toContain("workspaces");
  expect(tables).toContain("messages");
  expect(tables).toContain("status_events");
  expect(tables).toContain("allowlist");
  expect(tables).toContain("config");
  expect(tables).toContain("tool_allowlist");
  expect(tables).toContain("approvals");
  expect(tables).toContain("tasks_snapshot");
  expect(tables).toContain("agent_sessions");

  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(tool_events)")
    .all()
    .map((r) => r.name);
  expect(cols).toContain("agent_label");
  expect(cols).toContain("is_important");
});

test("runMigrations is idempotent", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  runMigrations(db);   // second call — no-op, no throw
  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("5");
});

describe("003_chat migration", () => {
  it("adds tool_events table and chat columns to messages", () => {
    const db = new Database(":memory:");
    runMigrations(db);

    const ver = db.query<{ value: string }, []>(
      "SELECT value FROM config WHERE key='schema_version'",
    ).get();
    expect(ver?.value).toBe("5");

    const cols = db.query<{ name: string }, []>(
      "PRAGMA table_info(messages)",
    ).all();
    const names = cols.map((c) => c.name);
    expect(names).toContain("correlation_id");
    expect(names).toContain("source");

    const te = db.query<{ name: string }, []>(
      "PRAGMA table_info(tool_events)",
    ).all();
    expect(te.length).toBeGreaterThan(0);
  });
});

test("003 creates tasks_snapshot table with FK to workspaces", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(tasks_snapshot)")
    .all()
    .map((c) => c.name);
  expect(cols).toEqual(["workspace_id", "tasks_json", "updated_at"]);
  const fks = db
    .query<{ table: string; to: string }, []>(
      "PRAGMA foreign_key_list(tasks_snapshot)",
    )
    .all();
  expect(fks[0]?.table).toBe("workspaces");
  expect(fks[0]?.to).toBe("id");
});
