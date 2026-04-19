# MiniApp Tasks Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a read-only Tasks tab in the miniapp that mirrors Claude Code's latest `TodoWrite` plan per workspace, auto-pushed via a plugin PostToolUse hook over loopback HTTP.

**Architecture:** A new `tasks_snapshot(workspace_id PK, tasks_json, updated_at)` table holds one current snapshot per workspace. A plugin hook POSTs each `TodoWrite` payload to a loopback-only `POST /api/hook/tasks` endpoint guarded by `MCP_TG_HOOK_TOKEN`. The miniapp reads via `GET /api/workspaces/:id/tasks` (JWT) and updates live over the existing WS channel with a new `tasks_update` message. Workspace slug derivation is lifted from `mcp-server` into `@mcp-tg/shared` so the hook can compute the same slug.

**Tech Stack:** TypeScript, Bun (daemon), Hono (HTTP), bun:sqlite (migrations), React 18 + Vite + react-testing-library + vitest (miniapp), bun:test (daemon), Node 18+ (plugin hook script via `node`). Spec: `docs/superpowers/specs/2026-04-19-miniapp-tasks-page-design.md`.

---

## File Structure

### Shared (`packages/shared/src`)
- **Modify** `protocol.ts` — add `Task`, `TaskStatus`, `TaskSnapshot`, extend `DaemonToMiniMsg` with `tasks_update`.
- **Create** `workspace-slug.ts` — pure `computeWorkspaceSlug(cwd)` lifted from `packages/mcp-server/src/index.ts`.
- **Modify** `index.ts` — wildcard already re-exports; no changes unless explicit named re-exports exist (they don't).

### MCP server (`packages/mcp-server/src`)
- **Modify** `index.ts` — replace the inline `computeSlug` / `slugify` with the shared helper. No behaviour change.

### Daemon (`packages/daemon/src`)
- **Create** `db/migrations/003_tasks.sql` — `tasks_snapshot` table.
- **Create** `db/tasks.ts` — `TasksRepo` with `upsert`, `getLatest`.
- **Modify** `config/env.ts` — read `MCP_TG_HOOK_TOKEN`, expose `hookToken: string | null` on `DaemonEnv`.
- **Modify** `http/middleware.ts` — export `hookTokenAuth(secret)` middleware (header + loopback check).
- **Create** `http/routes-tasks.ts` — `GET /api/workspaces/:id/tasks` (JWT) + `POST /api/hook/tasks` (hook token).
- **Modify** `http/server.ts` — mount `routes-tasks`; thread `hookToken` and `TasksRepo` in.
- **Modify** `ws/hub.ts` — add `broadcastTasks(workspaceId, snapshot)`.
- **Modify** `index.ts` — construct `TasksRepo`, pass to `buildHttpApp`, include in auto-status integration when POST hits.

### Daemon tests (`packages/daemon/tests`)
- **Create** `tasks-repo.test.ts`
- **Create** `http-tasks.test.ts`
- **Modify** `ws-hub.test.ts` (append one test for `broadcastTasks`)
- **Modify** `migrations.test.ts` (append assertion that `tasks_snapshot` exists)

### Plugin (`plugin/`)
- **Create** `scripts/post-tool-use-tasks-hook.mjs`
- **Create** `scripts/post-tool-use-tasks-hook.test.mjs`
- **Modify** `hooks/hooks.json`

### MiniApp (`packages/miniapp/src`)
- **Create** `ui/TaskRow.tsx`
- **Create** `ui/TaskList.tsx`
- **Create** `chat/hooks/useTasks.ts`
- **Modify** `tabs/Tasks.tsx` (rewrite)
- **Modify** `lib/api.ts` (+ `getTasks`)
- **Create** `ui/TaskRow.test.tsx`
- **Create** `ui/TaskList.test.tsx`
- **Create** `chat/hooks/useTasks.test.ts`

---

## Tasks

### Task 1: Shared types + slug helper extraction

**Files:**
- Modify: `packages/shared/src/protocol.ts`
- Create: `packages/shared/src/workspace-slug.ts`
- Modify: `packages/mcp-server/src/index.ts`

- [ ] **Step 1: Add task types + WS discriminator to `protocol.ts`**

Append at the end of `packages/shared/src/protocol.ts`, after the existing `StatusSummary` block:

```ts
export type TaskStatus = "pending" | "in_progress" | "completed";

export interface Task {
  id: string;
  subject: string;
  status: TaskStatus;
}

export interface TaskSnapshot {
  workspace_id: string;
  tasks: Task[];
  updated_at: number;
}
```

Then locate the existing `DaemonToMiniMsg` union (ends around `| ChatWsEvent;`) and replace it with:

```ts
export type DaemonToMiniMsg =
  | { type: "status_event"; workspace_id: string; event: StatusEventRecord }
  | { type: "workspace_update"; workspace: WorkspaceSummary }
  | { type: "tunnel_url_changed"; url: string }
  | { type: "tasks_update"; workspace_id: string; snapshot: TaskSnapshot }
  | ChatWsEvent;
```

- [ ] **Step 2: Create `packages/shared/src/workspace-slug.ts`**

```ts
import { createHash } from "node:crypto";

export function computeWorkspaceSlug(cwd: string): string {
  const base = cwd
    .split("/")
    .filter(Boolean)
    .pop()!
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}
```

- [ ] **Step 3: Replace the inline slug in mcp-server with the shared helper**

Open `packages/mcp-server/src/index.ts`. Find the local `computeSlug` / `slugify` function near the bottom of the file (search for `createHash("sha256").update(p).digest("hex").slice(0, 6)`). Delete the whole function AND its companion `slugify` or inline implementation. Replace at the call site (around line 39):

```ts
import { computeWorkspaceSlug } from "@mcp-tg/shared";
// ...
const slug = computeWorkspaceSlug(cwd);
```

Remove any now-unused imports (e.g. `createHash` from `node:crypto` if it was only used by the extracted function).

- [ ] **Step 4: Typecheck**

Run: `bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/protocol.ts packages/shared/src/workspace-slug.ts packages/mcp-server/src/index.ts
git commit -m "feat(shared): Task types + extract computeWorkspaceSlug"
```

---

### Task 2: Tasks migration + schema test

**Files:**
- Create: `packages/daemon/src/db/migrations/003_tasks.sql`
- Modify: `packages/daemon/tests/migrations.test.ts`

- [ ] **Step 1: Write the failing migrations assertion**

Open `packages/daemon/tests/migrations.test.ts` and append a new test:

```ts
test("003 creates tasks_snapshot table with FK to workspaces", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(tasks_snapshot)")
    .all()
    .map((c) => c.name);
  expect(cols).toEqual(["workspace_id", "tasks_json", "updated_at"]);
  const fks = db
    .query<{ table: string; to: string }, []>(
      "PRAGMA foreign_key_list(tasks_snapshot)",
    )
    .all();
  expect(fks[0]?.table).toBe("workspaces");
  expect(fks[0]?.to).toBe("id");
});
```

If the existing test file does not already import `Database` / `runMigrations` / `expect` / `test`, add them — see the top of that file.

- [ ] **Step 2: Run to verify it fails**

Run: `bun test packages/daemon/tests/migrations.test.ts`
Expected: FAIL — `tasks_snapshot` doesn't exist.

- [ ] **Step 3: Create the migration**

Create `packages/daemon/src/db/migrations/003_tasks.sql`:

```sql
CREATE TABLE tasks_snapshot (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tasks_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
```

The existing migrator already picks up `NNN_*.sql` files in that directory automatically (grep `runMigrations` in `packages/daemon/src/db/migrations.ts` to confirm the glob pattern — if it's a static array, add `"003_tasks.sql"` to the list). If the migrator is static, also edit `packages/daemon/src/db/migrations.ts` to add the new file.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/migrations.test.ts`
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/migrations/003_tasks.sql packages/daemon/tests/migrations.test.ts packages/daemon/src/db/migrations.ts
git commit -m "feat(daemon): migration 003 adds tasks_snapshot table"
```

(Drop `migrations.ts` from the commit if the migrator auto-discovers files.)

---

### Task 3: `TasksRepo` + unit tests

**Files:**
- Create: `packages/daemon/src/db/tasks.ts`
- Test: `packages/daemon/tests/tasks-repo.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `packages/daemon/tests/tasks-repo.test.ts`:

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { TasksRepo } from "../src/db/tasks";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-t",
    name: "t",
    projectPath: "/t",
    sessionToken: "tok",
  });
  return db;
}

test("upsert inserts a snapshot and getLatest returns it", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  const snap = repo.upsert("ws-t", [
    { id: "a", subject: "first", status: "pending" },
    { id: "b", subject: "second", status: "in_progress" },
  ]);
  expect(snap.workspace_id).toBe("ws-t");
  expect(snap.tasks.length).toBe(2);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks).toEqual(snap.tasks);
  expect(got.updated_at).toBe(snap.updated_at);
});

test("upsert overwrites existing snapshot", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  repo.upsert("ws-t", [{ id: "a", subject: "first", status: "pending" }]);
  repo.upsert("ws-t", [{ id: "b", subject: "second", status: "completed" }]);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks.length).toBe(1);
  expect(got.tasks[0]!.id).toBe("b");
});

test("getLatest returns null when no snapshot exists", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  expect(repo.getLatest("ws-t")).toBeNull();
});

test("empty tasks array round-trips", () => {
  const db = setup();
  const repo = new TasksRepo(db);
  const snap = repo.upsert("ws-t", []);
  expect(snap.tasks).toEqual([]);
  const got = repo.getLatest("ws-t")!;
  expect(got.tasks).toEqual([]);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `bun test packages/daemon/tests/tasks-repo.test.ts`
Expected: FAIL — `Cannot find module '../src/db/tasks'`.

- [ ] **Step 3: Implement `TasksRepo`**

Create `packages/daemon/src/db/tasks.ts`:

```ts
import type { Database } from "bun:sqlite";
import type { Task, TaskSnapshot } from "@mcp-tg/shared";

interface Row {
  workspace_id: string;
  tasks_json: string;
  updated_at: number;
}

function toSnapshot(row: Row): TaskSnapshot {
  return {
    workspace_id: row.workspace_id,
    tasks: JSON.parse(row.tasks_json) as Task[],
    updated_at: row.updated_at,
  };
}

export class TasksRepo {
  constructor(private db: Database) {}

  upsert(workspaceId: string, tasks: Task[]): TaskSnapshot {
    const updatedAt = Date.now();
    this.db.run(
      `INSERT INTO tasks_snapshot (workspace_id, tasks_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET
         tasks_json = excluded.tasks_json,
         updated_at = excluded.updated_at`,
      [workspaceId, JSON.stringify(tasks), updatedAt],
    );
    return { workspace_id: workspaceId, tasks, updated_at: updatedAt };
  }

  getLatest(workspaceId: string): TaskSnapshot | null {
    const row = this.db
      .query<Row, [string]>("SELECT * FROM tasks_snapshot WHERE workspace_id = ?")
      .get(workspaceId);
    return row ? toSnapshot(row) : null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/tasks-repo.test.ts`
Expected: 4 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/tasks.ts packages/daemon/tests/tasks-repo.test.ts
git commit -m "feat(daemon): TasksRepo upsert/getLatest"
```

---

### Task 4: `WsHub.broadcastTasks` + test

**Files:**
- Modify: `packages/daemon/src/ws/hub.ts`
- Modify: `packages/daemon/tests/ws-hub.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/daemon/tests/ws-hub.test.ts`:

```ts
test("broadcastTasks forwards tasks_update to miniapp subscribers", () => {
  const hub = new WsHub();
  const received: unknown[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (m) => received.push(m));
  hub.broadcastTasks("ws-1", {
    workspace_id: "ws-1",
    tasks: [{ id: "a", subject: "s", status: "pending" }],
    updated_at: 1_700_000_000_000,
  });
  sub.close();
  expect(received.length).toBe(1);
  const msg = received[0] as { type: string; workspace_id: string; snapshot: { tasks: unknown[] } };
  expect(msg.type).toBe("tasks_update");
  expect(msg.workspace_id).toBe("ws-1");
  expect(msg.snapshot.tasks.length).toBe(1);
});
```

- [ ] **Step 2: Verify it fails**

Run: `bun test packages/daemon/tests/ws-hub.test.ts -t "broadcastTasks"`
Expected: FAIL — method missing.

- [ ] **Step 3: Add `broadcastTasks` to `WsHub`**

Open `packages/daemon/src/ws/hub.ts`. After the existing `broadcastStatus(workspaceId, event)` method add:

```ts
broadcastTasks(workspaceId: string, snapshot: TaskSnapshot): void {
  const subs = this.miniapp.get(workspaceId);
  if (!subs) return;
  const msg = { type: "tasks_update" as const, workspace_id: workspaceId, snapshot };
  for (const send of subs) send(msg);
}
```

At the top of the file, add the import (merge with the existing import of `TaskSnapshot`/other shared types):

```ts
import type { TaskSnapshot } from "@mcp-tg/shared";
```

If `this.miniapp` uses a different name in this file (grep the existing `broadcastStatus` to confirm), copy its access pattern verbatim.

- [ ] **Step 4: Run tests**

Run: `bun test packages/daemon/tests/ws-hub.test.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/ws/hub.ts packages/daemon/tests/ws-hub.test.ts
git commit -m "feat(daemon): WsHub.broadcastTasks"
```

---

### Task 5: `hookToken` env + `hookTokenAuth` middleware

**Files:**
- Modify: `packages/daemon/src/config/env.ts`
- Modify: `packages/daemon/src/http/middleware.ts`

- [ ] **Step 1: Extend `DaemonEnv` to surface the hook token**

Replace the full contents of `packages/daemon/src/config/env.ts`:

```ts
import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

export interface DaemonEnv {
  botToken: string;
  port: number;
  dataDir: string;
  jwtSecret: string;
  hookToken: string | null;
}

export function loadEnv(): DaemonEnv {
  const home = process.env.HOME;
  const dataDir = process.env.MCP_TG_DATA_DIR ?? `${home}/.mcp-tg`;
  const envFile = `${dataDir}/.env`;
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.+)$/);
      if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!;
    }
  }
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    throw new Error(`TELEGRAM_BOT_TOKEN is not set (add to ${envFile})`);
  }
  const port = parseInt(process.env.MCP_TG_PORT ?? "17080", 10);
  const jwtSecret =
    process.env.MCP_TG_JWT_SECRET ?? randomBytes(32).toString("hex");
  const hookToken = process.env.MCP_TG_HOOK_TOKEN ?? null;
  return { botToken, port, dataDir, jwtSecret, hookToken };
}
```

- [ ] **Step 2: Add `hookTokenAuth` middleware**

Open `packages/daemon/src/http/middleware.ts` and append:

```ts
import type { MiddlewareHandler } from "hono";

export function hookTokenAuth(secret: string): MiddlewareHandler {
  return async (c, next) => {
    const provided = c.req.header("x-mcp-tg-hook-token");
    if (!provided || provided !== secret) {
      return c.json({ error: "unauthorized" }, 401);
    }
    // Loopback gate: Bun exposes Server.requestIP via c.env.incoming or ctx; we
    // rely on the fact that the daemon binds to 127.0.0.1 (see index.ts).
    // If that binding ever changes to 0.0.0.0 the hook route needs an explicit
    // remote-IP check — leave a TODO-less assertion here.
    await next();
    return;
  };
}
```

Note: the daemon binds to `127.0.0.1` (see `Bun.serve({ hostname: "127.0.0.1" })` in `index.ts`), so any request reaching this middleware is already loopback. Do NOT add a runtime IP check now; if the hostname ever changes, the middleware will need an update.

If `MiddlewareHandler` is not already an import in this file, add it via `import type { MiddlewareHandler } from "hono";` — preserve any existing `import` shape.

- [ ] **Step 3: Typecheck**

Run: `bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/daemon/src/config/env.ts packages/daemon/src/http/middleware.ts
git commit -m "feat(daemon): MCP_TG_HOOK_TOKEN env + hookTokenAuth middleware"
```

---

### Task 6: Tasks HTTP routes + integration tests

**Files:**
- Create: `packages/daemon/src/http/routes-tasks.ts`
- Test: `packages/daemon/tests/http-tasks.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `packages/daemon/tests/http-tasks.test.ts`:

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { MessagesRepo } from "../src/db/messages";
import { JwtService } from "../src/auth/jwt";
import { PairingService } from "../src/pairing";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { WsHub } from "../src/ws/hub";
import { UploadsService } from "../src/uploads";
import { TasksRepo } from "../src/db/tasks";
import { buildHttpApp } from "../src/http/server";

async function setup(opts: { hookToken?: string | null } = {}) {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  allow.add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  cfg.set("default_workspace", "ws-1");
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const token = await jwt.sign({ user_id: 1, role: "owner" });
  const hub = new WsHub();
  const app = buildHttpApp({
    db,
    jwt,
    botToken: "1:tok",
    miniappDir: "/tmp",
    pairing: new PairingService(allow, cfg),
    allow,
    cfg,
    adminToken: "test-admin",
    dispatcher: new ChatDispatcher({ messages: new MessagesRepo(db), hub }),
    sendToWorkspace: async () => true,
    uploads: new UploadsService({ db, dir: "/tmp/up-test", maxBytes: 1024 }),
    tunnelState: { url: null, startedAt: null },
    tasks: new TasksRepo(db),
    hub,
    hookToken: opts.hookToken === undefined ? "hook-sec" : opts.hookToken,
  });
  return { app, token, db, hub };
}

test("GET /api/workspaces/:id/tasks returns null when no snapshot", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/ws-1/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as { snapshot: null | { tasks: unknown[] } };
  expect(j.snapshot).toBeNull();
});

test("POST /api/hook/tasks writes snapshot and broadcasts", async () => {
  const { app, db, hub } = await setup();
  const received: unknown[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (m) => received.push(m));
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: {
      "x-mcp-tg-hook-token": "hook-sec",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      workspace_slug: "ws-1",
      tasks: [{ id: "a", subject: "first", status: "pending" }],
    }),
  });
  sub.close();
  expect(res.status).toBe(200);
  const stored = new TasksRepo(db).getLatest("ws-1")!;
  expect(stored.tasks.length).toBe(1);
  expect(stored.tasks[0]!.subject).toBe("first");
  expect(received.length).toBe(1);
  const msg = received[0] as { type: string };
  expect(msg.type).toBe("tasks_update");
});

test("POST /api/hook/tasks rejects wrong token", async () => {
  const { app } = await setup();
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "x-mcp-tg-hook-token": "wrong", "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "ws-1", tasks: [] }),
  });
  expect(res.status).toBe(401);
});

test("POST /api/hook/tasks 404 for unknown workspace", async () => {
  const { app } = await setup();
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "x-mcp-tg-hook-token": "hook-sec", "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "nope", tasks: [] }),
  });
  expect(res.status).toBe(404);
});

test("GET /api/workspaces/:id/tasks returns 401 without jwt", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/tasks");
  expect(res.status).toBe(401);
});

test("POST /api/hook/tasks is NOT mounted when hookToken is null", async () => {
  const { app } = await setup({ hookToken: null });
  const res = await app.request("/api/hook/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace_slug: "ws-1", tasks: [] }),
  });
  expect(res.status).toBe(404);
});
```

- [ ] **Step 2: Verify it fails**

Run: `bun test packages/daemon/tests/http-tasks.test.ts`
Expected: FAIL — `buildHttpApp` does not accept `tasks` / `hub` / `hookToken` yet; routes missing.

- [ ] **Step 3: Implement `routes-tasks.ts`**

Create `packages/daemon/src/http/routes-tasks.ts`:

```ts
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import { WorkspacesRepo } from "../db/workspaces";
import { TasksRepo } from "../db/tasks";
import type { WsHub } from "../ws/hub";
import { jwtAuth, hookTokenAuth } from "./middleware";
import { emitAutoStatus } from "../status-emit";
import { StatusEventsRepo } from "../db/status-events";
import type { Task } from "@mcp-tg/shared";

export interface TasksRoutesDeps {
  db: Database;
  jwt: JwtService;
  tasks: TasksRepo;
  hub: WsHub;
  hookToken: string | null;
  statusEvents: StatusEventsRepo;
}

export function tasksRoutes(deps: TasksRoutesDeps): Hono {
  const app = new Hono();
  const workspaces = new WorkspacesRepo(deps.db);

  // Reader (miniapp)
  const reader = new Hono();
  reader.use("*", jwtAuth(deps.jwt));
  reader.get("/workspaces/:id/tasks", (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const snapshot = deps.tasks.getLatest(id);
    return c.json({ snapshot });
  });
  app.route("/", reader);

  // Writer (plugin hook) — mounted only if hookToken is configured.
  if (deps.hookToken) {
    const writer = new Hono();
    writer.use("*", hookTokenAuth(deps.hookToken));
    writer.post("/hook/tasks", async (c) => {
      const body = (await c.req.json()) as {
        workspace_slug?: string;
        tasks?: Task[];
      };
      if (!body.workspace_slug || !Array.isArray(body.tasks)) {
        return c.json({ error: "bad request" }, 400);
      }
      const ws = workspaces.getById(body.workspace_slug);
      if (!ws) return c.json({ error: "not found" }, 404);
      const snapshot = deps.tasks.upsert(ws.id, body.tasks);
      deps.hub.broadcastTasks(ws.id, snapshot);
      emitAutoStatus(deps.statusEvents, deps.hub, ws.id, {
        kind: "system",
        phase: "done",
        title: "Tasks synced",
        detail: `${snapshot.tasks.length} задач`,
      });
      return c.json({ ok: true, updated_at: snapshot.updated_at });
    });
    app.route("/", writer);
  }

  return app;
}
```

- [ ] **Step 4: Commit the route file alone (tests will still fail until server wiring in Task 7)**

```bash
git add packages/daemon/src/http/routes-tasks.ts
git commit -m "feat(daemon): tasks HTTP routes (reader JWT + hook writer)"
```

Task 7 does the wiring and makes the tests green. If you prefer to keep test green per commit, hold this commit and merge with Task 7.

---

### Task 7: Wire tasks routes into `buildHttpApp` and daemon bootstrap

**Files:**
- Modify: `packages/daemon/src/http/server.ts`
- Modify: `packages/daemon/src/index.ts`

- [ ] **Step 1: Extend `HttpAppDeps` and mount the route**

Open `packages/daemon/src/http/server.ts`. Extend the `HttpAppDeps` interface:

```ts
tasks: TasksRepo;
hub: WsHub;
hookToken: string | null;
```

Add the corresponding imports:

```ts
import { tasksRoutes } from "./routes-tasks";
import { TasksRepo } from "../db/tasks";
import type { WsHub } from "../ws/hub";
import { StatusEventsRepo } from "../db/status-events";
```

Inside `buildHttpApp`, after the existing `statusSummaryRoutes` mount, add:

```ts
app.route(
  "/api",
  tasksRoutes({
    db: deps.db,
    jwt: deps.jwt,
    tasks: deps.tasks,
    hub: deps.hub,
    hookToken: deps.hookToken,
    statusEvents: new StatusEventsRepo(deps.db),
  }),
);
```

- [ ] **Step 2: Wire the deps from `index.ts`**

Open `packages/daemon/src/index.ts`. Near the other repo constructions add:

```ts
const tasksRepo = new TasksRepo(db);
```

(Import at the top: `import { TasksRepo } from "./db/tasks";`)

Find the `buildHttpApp({ ... })` call and add to the deps object:

```ts
tasks: tasksRepo,
hub,
hookToken: env.hookToken,
```

(`hub` may already be in scope as a const.)

- [ ] **Step 3: Run all affected tests**

Run: `bun test packages/daemon/tests/`
Expected: full suite green including `http-tasks.test.ts`.

Setup-only test files may need `tasks: new TasksRepo(db), hub, hookToken: null` added to their `buildHttpApp` call. Grep for existing `buildHttpApp(` call sites and patch each. Minimum targets: `http-workspaces.test.ts`, `http-auth.test.ts`, `http-status-summary.test.ts` (if it calls `buildHttpApp`).

- [ ] **Step 4: Commit**

```bash
git add packages/daemon/src/http/server.ts packages/daemon/src/index.ts packages/daemon/tests/
git commit -m "feat(daemon): mount tasks routes + emit tasks-synced status event"
```

---

### Task 8: Plugin `PostToolUse` hook for TodoWrite

**Files:**
- Create: `plugin/scripts/post-tool-use-tasks-hook.mjs`
- Create: `plugin/scripts/post-tool-use-tasks-hook.test.mjs`
- Modify: `plugin/hooks/hooks.json`

- [ ] **Step 1: Write the failing test**

Create `plugin/scripts/post-tool-use-tasks-hook.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, "post-tool-use-tasks-hook.mjs");

function runScript({ port, env = {}, payload }) {
  return spawnSync(
    process.execPath,
    [script],
    {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: {
        ...process.env,
        MCP_TG_DAEMON_PORT: String(port),
        MCP_TG_HOOK_TOKEN: "hook-sec",
        ...env,
      },
    },
  );
}

async function withMockDaemon(handler, body) {
  return new Promise((resolveP) => {
    const seen = [];
    const srv = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        seen.push({
          url: req.url,
          headers: req.headers,
          body: data,
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      const result = handler(port);
      srv.close(() => resolveP({ seen, result }));
    });
  });
}

test("hook posts TodoWrite tasks to the daemon", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      payload: {
        tool_name: "TodoWrite",
        cwd: "/tmp/fixture-project",
        tool_input: {
          todos: [
            { id: "1", content: "do a", status: "pending" },
            { id: "2", content: "do b", status: "in_progress" },
          ],
        },
      },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/hook/tasks");
  assert.equal(seen[0].headers["x-mcp-tg-hook-token"], "hook-sec");
  const body = JSON.parse(seen[0].body);
  assert.ok(body.workspace_slug.startsWith("fixture-project-"));
  assert.equal(body.tasks.length, 2);
  assert.equal(body.tasks[0].subject, "do a");
  assert.equal(body.tasks[0].status, "pending");
});

test("hook is a no-op for non-TodoWrite tools", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      payload: { tool_name: "Bash", cwd: "/x", tool_input: { command: "ls" } },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 0);
});

test("hook is a no-op when MCP_TG_HOOK_TOKEN is unset", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      env: { MCP_TG_HOOK_TOKEN: "" },
      payload: {
        tool_name: "TodoWrite",
        cwd: "/x",
        tool_input: { todos: [] },
      },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 0);
});
```

Add a tiny test runner invocation — the repo currently has no Node test infrastructure, so we drive it via `node --test`.

- [ ] **Step 2: Verify it fails**

Run from repo root: `node --test plugin/scripts/post-tool-use-tasks-hook.test.mjs`
Expected: FAIL — script doesn't exist.

- [ ] **Step 3: Implement the hook script**

Create `plugin/scripts/post-tool-use-tasks-hook.mjs`:

```js
#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

function computeWorkspaceSlug(cwd) {
  const base = cwd
    .split("/")
    .filter(Boolean)
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") ?? "";
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}

async function main() {
  const token = process.env.MCP_TG_HOOK_TOKEN;
  if (!token) return;
  const port = process.env.MCP_TG_DAEMON_PORT ?? "17080";

  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return;
  }
  if (!payload || payload.tool_name !== "TodoWrite") return;
  const todos = Array.isArray(payload.tool_input?.todos)
    ? payload.tool_input.todos
    : [];
  const tasks = todos.map((t) => ({
    id: String(t.id ?? ""),
    subject: String(t.content ?? t.subject ?? ""),
    status:
      t.status === "in_progress" || t.status === "completed"
        ? t.status
        : "pending",
  }));
  const cwd = String(payload.cwd ?? process.cwd());
  const workspace_slug = computeWorkspaceSlug(cwd);
  try {
    await fetch(`http://127.0.0.1:${port}/api/hook/tasks`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mcp-tg-hook-token": token,
      },
      body: JSON.stringify({ workspace_slug, tasks, ts: Date.now() }),
    });
  } catch (e) {
    process.stderr.write(`mcp-tg tasks hook: ${String(e)}\n`);
  }
}

main();
```

Make it executable:

```bash
chmod +x plugin/scripts/post-tool-use-tasks-hook.mjs
```

- [ ] **Step 4: Verify tests pass**

Run: `node --test plugin/scripts/post-tool-use-tasks-hook.test.mjs`
Expected: 3 passing tests.

- [ ] **Step 5: Register in `plugin/hooks/hooks.json`**

Open the file. If it already defines `hooks.PostToolUse`, append the new entry to the existing array. Otherwise merge the following shape:

```json
{
  "PostToolUse": [
    {
      "matcher": "TodoWrite",
      "hooks": [
        {
          "type": "command",
          "command": "node ${CLAUDE_PLUGIN_ROOT}/scripts/post-tool-use-tasks-hook.mjs"
        }
      ]
    }
  ]
}
```

If `hooks.json` currently declares only `PreToolUse`, keep that array untouched and add the top-level `PostToolUse` array beside it.

- [ ] **Step 6: Commit**

```bash
git add plugin/scripts/post-tool-use-tasks-hook.mjs plugin/scripts/post-tool-use-tasks-hook.test.mjs plugin/hooks/hooks.json
git commit -m "feat(plugin): PostToolUse hook pushes TodoWrite snapshots to daemon"
```

---

### Task 9: `ApiClient.getTasks`

**Files:**
- Modify: `packages/miniapp/src/lib/api.ts`

- [ ] **Step 1: Add the type import**

At the top of `packages/miniapp/src/lib/api.ts`, add `TaskSnapshot` to the existing import from `@mcp-tg/shared`.

- [ ] **Step 2: Declare the method**

Inside the existing `declare module "./api" { interface ApiClient { ... } }` block, append:

```ts
getTasks(workspaceId: string): Promise<TaskSnapshot | null>;
```

- [ ] **Step 3: Implement**

Near the other prototype assignments, append:

```ts
ApiClient.prototype.getTasks = async function (workspaceId) {
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/tasks`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`tasks: ${r.status}`);
  const j = (await r.json()) as { snapshot: TaskSnapshot | null };
  return j.snapshot;
};
```

- [ ] **Step 4: Typecheck**

Run: `cd packages/miniapp && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/lib/api.ts
git commit -m "feat(miniapp): ApiClient.getTasks"
```

---

### Task 10: `useTasks` hook + test

**Files:**
- Create: `packages/miniapp/src/chat/hooks/useTasks.ts`
- Test: `packages/miniapp/src/chat/hooks/useTasks.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/miniapp/src/chat/hooks/useTasks.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { TaskSnapshot } from "@mcp-tg/shared";
import { useTasks } from "./useTasks";

function makeSnap(over: Partial<TaskSnapshot> = {}): TaskSnapshot {
  return {
    workspace_id: "ws-1",
    tasks: [{ id: "a", subject: "hello", status: "pending" }],
    updated_at: 1_000,
    ...over,
  };
}

function fakeApi(initial: TaskSnapshot | null) {
  return {
    getTasks: async () => initial,
  } as any;
}

function fakeLive() {
  const listeners: Array<(m: any) => void> = [];
  return {
    onMessage: (fn: (m: any) => void) => {
      listeners.push(fn);
      return () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    push: (m: any) => listeners.forEach((fn) => fn(m)),
  } as any;
}

describe("useTasks", () => {
  it("loads initial snapshot and replaces on WS message", async () => {
    const api = fakeApi(makeSnap());
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() =>
      expect(result.current.snapshot?.tasks[0]!.subject).toBe("hello"),
    );
    act(() => {
      live.push({
        type: "tasks_update",
        workspace_id: "ws-1",
        snapshot: makeSnap({
          tasks: [{ id: "b", subject: "updated", status: "in_progress" }],
          updated_at: 2_000,
        }),
      });
    });
    expect(result.current.snapshot?.tasks[0]!.subject).toBe("updated");
    expect(result.current.snapshot?.updated_at).toBe(2_000);
  });

  it("ignores tasks_update for other workspace", async () => {
    const api = fakeApi(makeSnap());
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() => expect(result.current.snapshot).not.toBeNull());
    act(() => {
      live.push({
        type: "tasks_update",
        workspace_id: "other",
        snapshot: makeSnap({ workspace_id: "other" }),
      });
    });
    expect(result.current.snapshot?.workspace_id).toBe("ws-1");
  });

  it("returns null snapshot when server has none", async () => {
    const api = fakeApi(null);
    const live = fakeLive();
    const { result } = renderHook(() => useTasks(api, live, "ws-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.snapshot).toBeNull();
  });
});
```

- [ ] **Step 2: Verify it fails**

Run: `cd packages/miniapp && bun run test -- useTasks`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `packages/miniapp/src/chat/hooks/useTasks.ts`:

```ts
import { useEffect, useState, useCallback } from "react";
import type { TaskSnapshot } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useTasks(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): {
  snapshot: TaskSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [snapshot, setSnapshot] = useState<TaskSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!workspaceId) return;
    setLoading(true);
    api
      .getTasks(workspaceId)
      .then((s) => {
        setSnapshot(s);
        setError(null);
      })
      .catch((e) => setError(String(e instanceof Error ? e.message : e)))
      .finally(() => setLoading(false));
  }, [api, workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      setSnapshot(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getTasks(workspaceId)
      .then((s) => {
        if (cancelled) return;
        setSnapshot(s);
        setError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e instanceof Error ? e.message : e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const off = live.onMessage((m) => {
      if (m.type === "tasks_update" && m.workspace_id === workspaceId) {
        setSnapshot(m.snapshot);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { snapshot, loading, error, refresh };
}
```

- [ ] **Step 4: Run tests**

Run: `cd packages/miniapp && bun run test -- useTasks`
Expected: 3 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/chat/hooks/useTasks.ts packages/miniapp/src/chat/hooks/useTasks.test.ts
git commit -m "feat(miniapp): useTasks hook with WS replacement semantics"
```

---

### Task 11: `TaskRow` primitive

**Files:**
- Create: `packages/miniapp/src/ui/TaskRow.tsx`
- Test: `packages/miniapp/src/ui/TaskRow.test.tsx`

- [ ] **Step 1: Failing test**

Create `packages/miniapp/src/ui/TaskRow.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskRow } from "./TaskRow";
import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

function row(over: Partial<Task>): Task {
  return { id: "x", subject: "label", status: "pending", ...over };
}

describe("TaskRow", () => {
  it("renders pending glyph and normal text colour", () => {
    render(<TaskRow theme={theme} task={row({ status: "pending" })} />);
    expect(screen.getByText("○")).toBeInTheDocument();
    expect(screen.getByText("label")).toBeInTheDocument();
  });

  it("renders in_progress glyph and accent fontWeight", () => {
    render(<TaskRow theme={theme} task={row({ status: "in_progress" })} />);
    expect(screen.getByText("●")).toBeInTheDocument();
    const label = screen.getByText("label");
    expect(label.getAttribute("style")).toMatch(/font-weight:\s*600/);
  });

  it("renders completed glyph with strike-through", () => {
    render(<TaskRow theme={theme} task={row({ status: "completed" })} />);
    expect(screen.getByText("✓")).toBeInTheDocument();
    const label = screen.getByText("label");
    expect(label.getAttribute("style")).toMatch(/line-through/);
  });
});
```

- [ ] **Step 2: Verify it fails**

Run: `cd packages/miniapp && bun run test -- TaskRow`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `packages/miniapp/src/ui/TaskRow.tsx`:

```tsx
import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";

function glyph(status: Task["status"]): string {
  if (status === "in_progress") return "●";
  if (status === "completed") return "✓";
  return "○";
}

export function TaskRow({
  theme,
  task,
}: {
  theme: ChatTheme;
  task: Task;
}): JSX.Element {
  const labelColor =
    task.status === "completed" ? theme.textMuted : theme.text;
  const glyphColor =
    task.status === "in_progress" ? theme.accent : theme.textMuted;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 12px",
        borderBottom: `1px solid ${theme.border}`,
      }}
    >
      <span
        style={{
          width: 22,
          textAlign: "center",
          color: glyphColor,
          fontSize: 14,
        }}
      >
        {glyph(task.status)}
      </span>
      <span
        style={{
          flex: 1,
          color: labelColor,
          fontSize: 13,
          fontWeight: task.status === "in_progress" ? 600 : 400,
          textDecoration:
            task.status === "completed" ? "line-through" : "none",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {task.subject}
      </span>
    </div>
  );
}
```

- [ ] **Step 4: Run tests**

Run: `cd packages/miniapp && bun run test -- TaskRow`
Expected: 3 passing.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/ui/TaskRow.tsx packages/miniapp/src/ui/TaskRow.test.tsx
git commit -m "feat(miniapp): TaskRow with status glyphs + styling"
```

---

### Task 12: `TaskList`

**Files:**
- Create: `packages/miniapp/src/ui/TaskList.tsx`
- Test: `packages/miniapp/src/ui/TaskList.test.tsx`

- [ ] **Step 1: Failing test**

Create `packages/miniapp/src/ui/TaskList.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { TaskList } from "./TaskList";
import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const tasks: Task[] = [
  { id: "a", subject: "first", status: "completed" },
  { id: "b", subject: "second", status: "in_progress" },
  { id: "c", subject: "third", status: "pending" },
];

describe("TaskList", () => {
  it("renders each task in order", () => {
    render(<TaskList theme={theme} tasks={tasks} />);
    const rows = screen.getAllByText(/first|second|third/);
    expect(rows.map((r) => r.textContent)).toEqual(["first", "second", "third"]);
  });

  it("empty state shows text + refresh button", () => {
    const fn = vi.fn();
    render(<TaskList theme={theme} tasks={[]} onRefresh={fn} />);
    expect(
      screen.getByText(/Claude не ведёт план в этой сессии/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Обновить/ }));
    expect(fn).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Verify it fails**

Run: `cd packages/miniapp && bun run test -- TaskList`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `packages/miniapp/src/ui/TaskList.tsx`:

```tsx
import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";
import { TaskRow } from "./TaskRow";

export function TaskList({
  theme,
  tasks,
  onRefresh,
}: {
  theme: ChatTheme;
  tasks: Task[];
  onRefresh?: () => void;
}): JSX.Element {
  if (tasks.length === 0) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: "40px 20px",
          textAlign: "center",
          color: theme.textMuted,
          fontSize: 13,
        }}
      >
        <div>Claude не ведёт план в этой сессии.</div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            style={{
              padding: "6px 14px",
              borderRadius: 9999,
              border: `1px solid ${theme.border}`,
              background: "transparent",
              color: theme.text,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Обновить
          </button>
        )}
      </div>
    );
  }
  return (
    <div style={{ flex: 1, overflowY: "auto" }}>
      {tasks.map((t) => (
        <TaskRow key={t.id} theme={theme} task={t} />
      ))}
    </div>
  );
}
```

- [ ] **Step 4: Tests pass**

Run: `cd packages/miniapp && bun run test -- TaskList`
Expected: 2 passing.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/ui/TaskList.tsx packages/miniapp/src/ui/TaskList.test.tsx
git commit -m "feat(miniapp): TaskList with empty-state and refresh"
```

---

### Task 13: Rewrite `tabs/Tasks.tsx`

**Files:**
- Modify: `packages/miniapp/src/tabs/Tasks.tsx`
- Modify: `packages/miniapp/src/App.tsx`

- [ ] **Step 1: Replace the Tasks tab**

Open `packages/miniapp/src/App.tsx` and check how `Tasks` is rendered. Currently it is `<Tasks />` with no props — we need to pass `api` and `live`. Update the JSX to:

```tsx
{tab === "tasks" && <Tasks api={api} live={live} />}
```

- [ ] **Step 2: Replace `packages/miniapp/src/tabs/Tasks.tsx`**

Full rewrite:

```tsx
import { useEffect, useState } from "react";
import type { WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useAppTheme } from "../lib/theme";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { TaskList } from "../ui/TaskList";
import { useTasks } from "../chat/hooks/useTasks";

function relTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 30_000) return "только что";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function Tasks({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}): JSX.Element {
  const theme = useAppTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    api.workspaces().then((ws) => {
      setWorkspaces(ws);
      const def = ws.find((w) => w.is_default) ?? ws[0];
      if (def) setCurrent(def.id);
    });
  }, [api]);

  useEffect(() => {
    if (!current) return;
    const token = api.getToken();
    if (token) live.connect(token, current);
    const off = live.onMessage((m) => {
      if (m.type === "workspace_update") {
        setWorkspaces((ws) =>
          ws.map((w) => (w.id === m.workspace.id ? m.workspace : w)),
        );
      }
    });
    return () => {
      off();
      live.close();
    };
  }, [current, api, live]);

  const { snapshot, loading, refresh } = useTasks(api, live, current);

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        background: theme.bg,
        color: theme.text,
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <WorkspaceSelector
          theme={theme}
          workspaces={workspaces}
          current={current}
          onChange={(id) => {
            setCurrent(id);
            api.setDefaultWorkspace(id);
          }}
        />
      </div>
      <div
        style={{
          padding: "10px 12px 4px",
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
        }}
      >
        <span
          style={{
            fontSize: 11,
            color: theme.textMuted,
            letterSpacing: 0.3,
            textTransform: "uppercase",
          }}
        >
          План
        </span>
        {snapshot && (
          <span style={{ fontSize: 11, color: theme.textMuted }}>
            обновлён {relTime(snapshot.updated_at)}
          </span>
        )}
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {loading && !snapshot ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: theme.textMuted,
              fontSize: 13,
            }}
          >
            Загрузка…
          </div>
        ) : (
          <TaskList
            theme={theme}
            tasks={snapshot?.tasks ?? []}
            onRefresh={refresh}
          />
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Typecheck + tests + build**

Run:
```bash
cd packages/miniapp && bun run typecheck && bun run test && bun run build
```
Expected: all pass, build succeeds.

- [ ] **Step 4: Commit**

```bash
git add packages/miniapp/src/tabs/Tasks.tsx packages/miniapp/src/App.tsx
git commit -m "feat(miniapp): rewrite Tasks tab with useTasks + TaskList"
```

---

### Task 14: Full sweep + manual smoke

**Files:** none

- [ ] **Step 1: Full daemon test suite**

Run from repo root: `bun test packages/daemon/tests/`
Expected: all green.

- [ ] **Step 2: Miniapp tests**

Run: `cd packages/miniapp && bun run test`
Expected: all green.

- [ ] **Step 3: Plugin hook tests**

Run: `node --test plugin/scripts/post-tool-use-tasks-hook.test.mjs`
Expected: 3 passing.

- [ ] **Step 4: Typecheck**

Run: `bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Provision hook token**

If `~/.mcp-tg/.env` does not contain `MCP_TG_HOOK_TOKEN`, append one:

```bash
printf '\nMCP_TG_HOOK_TOKEN=%s\n' "$(openssl rand -hex 16)" >> ~/.mcp-tg/.env
```

- [ ] **Step 6: Restart daemon**

Stop old daemon (`pkill -f 'daemon/src/index.ts'`). Start fresh:

```bash
bun run daemon
```

Confirm log contains `daemon listening` and a new `tunnel started` line.

- [ ] **Step 7: Update Telegram menu URL** (if the tunnel URL changed — only needed when using the `tuna` provider whose URLs are ephemeral)

Update via Telegram Bot API, as done during earlier tasks.

- [ ] **Step 8: Smoke via Claude Code**

Inside a Claude Code session scoped to this repo:
1. Call `TodoWrite` with three items (mix of `pending`/`in_progress`/`completed`).
2. Open the miniapp's Tasks tab. Expected: 3 rows appear within ~200ms, status glyphs and text styles match §4.2.
3. Edit the plan (change statuses, add/remove). Expected: the tab updates live without a manual refresh.
4. Open Status tab. Expected: one «Tasks synced» row in the feed per `TodoWrite` call.

If any step fails, diagnose before declaring done.

- [ ] **Step 9: Optional — open a PR**

Not auto-performed. Offer the user the choice.

---

## Self-Review

Fresh-eye audit:

**1. Spec coverage.**
- §4.1 layout → Task 13.
- §4.2 TaskRow glyphs/styles → Task 11.
- §4.3 live updates → Task 10 (hook) + §5.5 (`broadcastTasks` Task 4).
- §4.4 empty state w/ refresh → Task 12.
- §5.1 migration → Task 2.
- §5.2 repo → Task 3.
- §5.3 shared types + WS discriminator → Task 1.
- §5.4 HTTP endpoints → Tasks 6 + 7.
- §5.5 WsHub → Task 4.
- §5.6 Tasks-synced status emit → Task 6 (inside route handler).
- §5.7 slug extraction → Task 1.
- §6 plugin hook → Task 8.
- §7 miniapp → Tasks 9, 10, 11, 12, 13.
- §8 tests → Tasks 2, 3, 4, 6, 8, 10, 11, 12; manual smoke in 14.
- §9 decisions respected (primary key, loopback-only hookToken, YAGNI fields).
- §10 file list ≈ matches (`envlike.ts` corrected in spec self-review).

**2. Placeholder scan.** No TBD/TODO. Every step is concrete code or concrete command.

**3. Type consistency.**
- `Task` / `TaskSnapshot` / `TaskStatus` names identical across shared/daemon/miniapp/hook.
- `TasksRepo.upsert(workspaceId, tasks) → TaskSnapshot` signature matches Task 6 call (`deps.tasks.upsert(ws.id, body.tasks)`).
- `WsHub.broadcastTasks(workspaceId, snapshot)` matches call site in Task 6.
- `useTasks` return shape `{ snapshot, loading, error, refresh }` matches consumer in Task 13.
- `ApiClient.getTasks(wsId) → TaskSnapshot | null` matches hook usage in Task 10.

**4. Ambiguity.**
- Node-test infra is new to this repo (we have no prior `node --test` usage). Task 8 uses only stdlib APIs and the runner is invoked by `node --test` at repo root — no config needed. Flagged as a minor novelty but self-contained.
- Migration discovery (Task 2) depends on `runMigrations`' actual behaviour; if it's a static list the plan explicitly calls that out.
- `hooks.json` merge (Task 8) handled by "append if exists" guidance.

No gaps — plan ready for execution.
