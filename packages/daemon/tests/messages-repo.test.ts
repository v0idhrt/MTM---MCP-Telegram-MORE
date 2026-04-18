import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { MessagesRepo } from "../src/db/messages";
import { WorkspacesRepo } from "../src/db/workspaces";

describe("MessagesRepo (chat extensions)", () => {
  let db: Database;
  let repo: MessagesRepo;

  beforeEach(() => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    repo = new MessagesRepo(db);
  });

  it("inserts inbound with source=miniapp and correlation_id", () => {
    const id = repo.insertInbound({
      workspaceId: "w1", chatId: "c1", tgMessageId: 0,
      userText: "hi", source: "miniapp", correlationId: "abc",
    });
    expect(id).toBeGreaterThan(0);
  });

  it("findByCorrelation returns the row (idempotency)", () => {
    repo.insertInbound({
      workspaceId: "w1", chatId: "c1", tgMessageId: 0,
      userText: "hi", source: "miniapp", correlationId: "dup",
    });
    const row = repo.findByCorrelation("dup");
    expect(row?.text).toBe("hi");
  });

  it("page returns rows ordered by created_at ASC after cursor", () => {
    for (let i = 0; i < 5; i++) {
      repo.insertOutbound({
        workspaceId: "w1", chatId: "c1", tgMessageId: i, text: `m${i}`, agent: "main",
      });
    }
    const first = repo.page("w1", null, 3);
    expect(first.items.length).toBe(3);
    const firstIds = first.items.map((i) => i.id);
    expect(firstIds).toEqual([...firstIds].sort((a, b) => a - b));

    const second = repo.page("w1", first.next_cursor, 10);
    expect(second.items.length).toBe(2);
    const secondIds = second.items.map((i) => i.id);
    expect(secondIds).toEqual([...secondIds].sort((a, b) => a - b));

    const allIds = [...firstIds, ...secondIds];
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds.length).toBe(5);
  });
});
