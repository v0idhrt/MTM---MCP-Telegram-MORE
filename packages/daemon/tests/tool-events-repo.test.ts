import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";

describe("ToolEventsRepo", () => {
  let db: Database;
  let repo: ToolEventsRepo;
  beforeEach(() => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    repo = new ToolEventsRepo(db);
  });

  it("inserts and pages tool events", () => {
    for (let i = 0; i < 4; i++) {
      repo.insert({
        workspaceId: "w1", agent: "main", toolName: "Read",
        argsSummary: `f${i}`, phase: "done", durationMs: 100 + i,
      });
    }
    const page = repo.page("w1", null, 3);
    expect(page.items.length).toBe(3);
    const all = repo.page("w1", page.next_cursor, 10);
    expect(all.items.length).toBe(1);
  });
});
