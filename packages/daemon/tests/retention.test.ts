import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { StatusEventsRepo } from "../src/db/status-events";
import { runRetention } from "../src/retention";

test("runRetention deletes old status_events respecting config", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  db.run(
    "INSERT INTO workspaces (id, name, project_path, session_token, created_at) VALUES ('w','w','/p','t',?)",
    [Date.now()],
  );
  const st = new StatusEventsRepo(db);
  const oldId = st.insert("w", { phase: "start", title: "old" }).id;
  db.run("UPDATE status_events SET created_at = ? WHERE id = ?", [1000, oldId]);
  st.insert("w", { phase: "done", title: "new" });

  const deleted = runRetention(db);
  expect(deleted).toBe(1);
});
