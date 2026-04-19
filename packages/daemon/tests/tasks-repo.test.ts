import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { TasksRepo } from "../src/db/tasks";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-t",
    name: "t",
    projectPath: "/t",
    sessionToken: "tok",
  });
  return db;
}

test("upsert inserts a snapshot and getLatest returns it", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  const snap = repo.upsert("ws-t", [
    { id: "a", subject: "first", status: "pending" },
    { id: "b", subject: "second", status: "in_progress" },
  ]);
  expect(snap.workspace_id).toBe("ws-t");
  expect(snap.tasks.length).toBe(2);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks).toEqual(snap.tasks);
  expect(got.updated_at).toBe(snap.updated_at);
});

test("upsert overwrites existing snapshot", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  repo.upsert("ws-t", [{ id: "a", subject: "first", status: "pending" }]);
  repo.upsert("ws-t", [{ id: "b", subject: "second", status: "completed" }]);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks.length).toBe(1);
  expect(got.tasks[0]!.id).toBe("b");
});

test("getLatest returns null when no snapshot exists", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  expect(repo.getLatest("ws-t")).toBeNull();
});

test("empty tasks array round-trips", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  const snap = repo.upsert("ws-t", []);
  expect(snap.tasks).toEqual([]);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks).toEqual([]);
});
