import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { MessagesRepo } from "../src/db/messages";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { chatRoutes } from "../src/http/routes-chat";
import { Hono } from "hono";

async function call(app: Hono, path: string, token: string) {
  return app.fetch(new Request(`http://t${path}`, {
    headers: { authorization: `Bearer ${token}` },
  }));
}

describe("GET /workspaces/:id/messages", () => {
  let db: Database, jwt: JwtService, app: Hono, token: string;
  beforeEach(async () => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    const m = new MessagesRepo(db);
    for (let i = 0; i < 3; i++) {
      m.insertOutbound({ workspaceId: "w1", chatId: "c1", tgMessageId: i, text: `m${i}`, agent: "main" });
    }
    jwt = new JwtService("secret");
    token = await jwt.sign({ user_id: 1, role: "user" });
    app = new Hono().route("/api", chatRoutes({
      db, jwt,
      messages: m,
      toolEvents: new ToolEventsRepo(db),
    } as never));
  });

  it("returns messages page", async () => {
    const res = await call(app, "/api/workspaces/w1/messages?limit=2", token);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages.length).toBe(2);
    expect(typeof body.next_cursor).toBe("string");
  });

  it("rejects unknown workspace", async () => {
    const res = await call(app, "/api/workspaces/zzz/messages", token);
    expect(res.status).toBe(404);
  });
});
