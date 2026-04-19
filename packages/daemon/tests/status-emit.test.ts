import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { WsHub } from "../src/ws/hub";
import { emitAutoStatus } from "../src/status-emit";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  return { db, repo: new StatusEventsRepo(db), hub: new WsHub() };
}

test("emitAutoStatus inserts row with kind encoded into tags", () => {
  const { db, repo, hub } = setup();
  emitAutoStatus(repo, hub, "ws-1", {
    kind: "tool",
    phase: "start",
    title: "reply",
    tags: ["user-tag"],
  });
  const row = db
    .query<{ tags_json: string; title: string }, []>(
      "SELECT tags_json, title FROM status_events WHERE workspace_id='ws-1'",
    )
    .get()!;
  expect(row.title).toBe("reply");
  const tags = JSON.parse(row.tags_json) as string[];
  expect(tags).toContain("kind:tool");
  expect(tags).toContain("user-tag");
});

test("emitAutoStatus broadcasts to miniapp subscribers", () => {
  const { repo, hub } = setup();
  const received: unknown[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (m) => received.push(m));
  emitAutoStatus(repo, hub, "ws-1", {
    kind: "system",
    phase: "done",
    title: "Tunnel ready",
  });
  sub.close();
  expect(received.length).toBe(1);
  const msg = received[0] as { type: string; event: { title: string } };
  expect(msg.type).toBe("status_event");
  expect(msg.event.title).toBe("Tunnel ready");
});

test("emitAutoStatus without kind still writes row (no kind tag)", () => {
  const { db, repo, hub } = setup();
  emitAutoStatus(repo, hub, "ws-1", { phase: "start", title: "plain" });
  const row = db
    .query<{ tags_json: string | null }, []>(
      "SELECT tags_json FROM status_events WHERE workspace_id='ws-1'",
    )
    .get()!;
  if (row.tags_json) {
    const tags = JSON.parse(row.tags_json) as string[];
    expect(tags.some((t) => t.startsWith("kind:"))).toBe(false);
  }
});
