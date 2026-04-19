import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ConfigRepo } from "../src/db/config";
import { ApprovalsRepo } from "../src/db/approvals";
import { ToolAllowlistRepo } from "../src/db/tool-allowlist";
import { StatusEventsRepo } from "../src/db/status-events";
import { WsHub } from "../src/ws/hub";
import { ApprovalsService } from "../src/approvals";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  const cfg = new ConfigRepo(db);
  cfg.set("tg_approvals_enabled", "true");
  cfg.set("default_workspace", "ws-1");
  const workspaces = new WorkspacesRepo(db);
  workspaces.upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  const svc = new ApprovalsService({
    cfg,
    allow: new ToolAllowlistRepo(db),
    approvals: new ApprovalsRepo(db),
    workspaces,
    api: {
      sendMessage: async () => ({ message_id: 1 }),
      editMessageText: async () => ({}),
    } as any,
    approvalChatId: () => "123",
    hub: new WsHub(),
    statusEvents: new StatusEventsRepo(db),
  });
  return { db, svc };
}

test("approval create then approve emits kind:approval start + done with shared correlation", async () => {
  const { db, svc } = setup();
  const p = svc.request({ tool_name: "Bash", tool_input: "ls", cwd: "/a" });
  await new Promise((r) => setTimeout(r, 0));
  const id = Array.from((svc as any).pending.keys())[0] as string;
  svc.decideExternal(id, "allow");
  await p;
  const events = new StatusEventsRepo(db).listRecent("ws-1", 10);
  const approvalEvents = events.filter((e) => e.kind === "approval");
  expect(approvalEvents.length).toBe(2);
  const phases = approvalEvents.map((e) => e.phase).sort();
  expect(phases).toEqual(["done", "start"]);
  expect(approvalEvents[0]!.correlation_id).toBe(approvalEvents[1]!.correlation_id);
});

test("approval deny emits error phase", async () => {
  const { db, svc } = setup();
  const p = svc.request({ tool_name: "Bash", tool_input: "rm -rf /", cwd: "/a" });
  await new Promise((r) => setTimeout(r, 0));
  const id = Array.from((svc as any).pending.keys())[0] as string;
  svc.decideExternal(id, "deny");
  await p;
  const events = new StatusEventsRepo(db).listRecent("ws-1", 10);
  const approvalEvents = events.filter((e) => e.kind === "approval");
  const phases = approvalEvents.map((e) => e.phase).sort();
  expect(phases).toEqual(["error", "start"]);
});
