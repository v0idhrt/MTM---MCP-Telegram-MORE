import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";

test("runMigrations applies 001 on empty DB and sets schema_version=1", () => {
  const db = new Database(":memory:");
  runMigrations(db);

  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("1");

  const tables = db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  expect(tables).toContain("workspaces");
  expect(tables).toContain("messages");
  expect(tables).toContain("status_events");
  expect(tables).toContain("allowlist");
  expect(tables).toContain("config");
});

test("runMigrations is idempotent", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  runMigrations(db);   // second call — no-op, no throw
  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("1");
});
