import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";
import { recordStatusAsToolEvent } from "../src/ws/routes";

describe("status → tool_event recording", () => {
  it("writes a tool_event when status payload has tool_name tag", () => {
    const db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    const repo = new ToolEventsRepo(db);
    recordStatusAsToolEvent(repo, "w1", {
      agent: "main",
      phase: "done",
      title: "Read bot.ts",
      tags: ["tool:Read"],
    });
    const page = repo.page("w1", null, 10);
    expect(page.items.length).toBe(1);
    expect(page.items[0]?.tool_name).toBe("Read");
  });
});
