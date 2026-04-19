import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { runMigrations } from "../src/db/migrations";
import { MessagesRepo } from "../src/db/messages";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { chatRoutes } from "../src/http/routes-chat";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { WsHub } from "../src/ws/hub";

describe("POST /workspaces/:id/send", () => {
  let db: Database, jwt: JwtService, app: Hono, token: string;
  let dispatched: { id: string; text?: string }[];

  beforeEach(async () => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    jwt = new JwtService("secret");
    token = await jwt.sign({ user_id: 1, role: "user" });
    const messages = new MessagesRepo(db);
    const hub = new WsHub();
    const disp = new ChatDispatcher({ messages, hub });
    dispatched = [];
    app = new Hono().route("/api", chatRoutes({
      db, jwt, messages,
      toolEvents: new ToolEventsRepo(db),
      dispatcher: disp,
      sendToWorkspace: async (id, payload) => {
        dispatched.push({ id, text: payload.text });
        return true;
      },
      uploads: { pathOf: () => null } as never,
    }));
  });

  it("inserts inbound + dispatches to workspace MCP", async () => {
    const res = await app.fetch(new Request("http://t/api/workspaces/w1/send", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "hello", correlation_id: "abc" }),
    }));
    expect(res.status).toBe(200);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.text).toBe("hello");
  });

  it("returns same id on duplicate correlation (idempotent)", async () => {
    const send = () => app.fetch(new Request("http://t/api/workspaces/w1/send", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "hello", correlation_id: "dup" }),
    }));
    const a = await (await send()).json();
    const b = await (await send()).json();
    expect(b.id).toBe(a.id);
  });
});
