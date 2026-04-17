import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { MessagesRepo } from "../src/db/messages";
import { ConfigRepo } from "../src/db/config";

let db: Database;
beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  db.run(
    "INSERT INTO workspaces (id, name, project_path, session_token, created_at) VALUES ('ws-1','ws','/p','t',?)",
    [Date.now()]
  );
});

test("AllowlistRepo add/has/list/remove", () => {
  const a = new AllowlistRepo(db);
  a.add({ userId: 10, username: "foo", role: "owner" });
  expect(a.has(10)).toBe(true);
  expect(a.has(99)).toBe(false);
  expect(a.list().length).toBe(1);
  a.remove(10);
  expect(a.has(10)).toBe(false);
});

test("MessagesRepo insert + listByWorkspace", () => {
  const m = new MessagesRepo(db);
  m.insertInbound({ workspaceId: "ws-1", chatId: "c1", tgMessageId: 11, userText: "hi" });
  m.insertOutbound({ workspaceId: "ws-1", chatId: "c1", tgMessageId: 12, text: "hello", agent: "main" });
  const list = m.listByWorkspace("ws-1", 10);
  expect(list.length).toBe(2);
});

test("ConfigRepo get/set/delete", () => {
  const c = new ConfigRepo(db);
  expect(c.get("policy")).toBe("pairing");
  c.set("policy", "allowlist");
  expect(c.get("policy")).toBe("allowlist");
  c.delete("policy");
  expect(c.get("policy")).toBeNull();
});
