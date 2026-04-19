import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { StatusEventsRepo } from "../src/db/status-events";
import { WorkspacesRepo } from "../src/db/workspaces";

let db: Database;
let repo: StatusEventsRepo;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  db.run(
    "INSERT INTO workspaces (id, name, project_path, session_token, created_at) VALUES ('ws-1','ws','/p','t',?)",
    [Date.now()]
  );
  repo = new StatusEventsRepo(db);
});

test("insert returns record with id and created_at", () => {
  const rec = repo.insert("ws-1", {
    phase: "start",
    title: "Hello",
    agent: "main"
  });
  expect(rec.id).toBeGreaterThan(0);
  expect(rec.workspace_id).toBe("ws-1");
  expect(rec.created_at).toBeGreaterThan(0);
});

test("defaults agent to main", () => {
  const rec = repo.insert("ws-1", { phase: "progress", title: "x" });
  expect(rec.agent).toBe("main");
});

test("listRecent returns newest first", () => {
  repo.insert("ws-1", { phase: "start", title: "A" });
  repo.insert("ws-1", { phase: "done", title: "B" });
  const list = repo.listRecent("ws-1", 10);
  expect(list.map((r) => r.title)).toEqual(["B", "A"]);
});

test("purgeOlderThan deletes only old rows", () => {
  const oldId = repo.insert("ws-1", { phase: "start", title: "old" }).id;
  db.run("UPDATE status_events SET created_at = ? WHERE id = ?", [1000, oldId]);
  repo.insert("ws-1", { phase: "done", title: "new" });
  const deleted = repo.purgeOlderThan(Date.now() - 10_000);
  expect(deleted).toBe(1);
});

test("toRecord exposes kind field when tags contains kind:<value>", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-k",
    name: "k",
    projectPath: "/k",
    sessionToken: "t",
  });
  const repo = new StatusEventsRepo(db);
  repo.insert("ws-k", {
    phase: "start",
    title: "tool-call",
    tags: ["kind:tool", "other"],
  });
  const rec = repo.listRecent("ws-k", 1)[0]!;
  expect(rec.kind).toBe("tool");
  expect(rec.tags).toEqual(["other"]);
});
