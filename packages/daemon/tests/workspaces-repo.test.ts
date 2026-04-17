import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { computeSlug } from "../src/workspaces/slug";

let db: Database;
let repo: WorkspacesRepo;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  repo = new WorkspacesRepo(db);
});

test("upsertOnConnect creates new workspace", () => {
  const id = computeSlug("/proj/a");
  const ws = repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  expect(ws.id).toBe(id);
  expect(ws.online).toBe(true);
});

test("upsertOnConnect updates existing workspace session_token", () => {
  const id = computeSlug("/proj/a");
  repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  const ws = repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t2" });
  expect(ws.online).toBe(true);
});

test("markOffline clears session_token", () => {
  const id = computeSlug("/proj/a");
  repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  repo.markOffline(id);
  const ws = repo.getById(id)!;
  expect(ws.online).toBe(false);
});

test("list returns workspaces ordered by last_seen_at desc", () => {
  repo.upsertOnConnect({ id: "a-1", name: "a", projectPath: "/a", sessionToken: "t1" });
  repo.upsertOnConnect({ id: "b-2", name: "b", projectPath: "/b", sessionToken: "t2" });
  const list = repo.list();
  expect(list.map(w => w.id)).toEqual(["b-2", "a-1"]);
});
