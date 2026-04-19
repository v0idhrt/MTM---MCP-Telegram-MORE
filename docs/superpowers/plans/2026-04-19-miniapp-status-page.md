# MiniApp Status Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the empty Status tab into a populated per-workspace page with a 5-card dashboard strip and a live activity feed, backed by daemon-side auto-emission into `status_events`.

**Architecture:** Backend writes `status_events` rows automatically for MCP tool calls, approval transitions, MCP connect/disconnect and tunnel readiness; each row carries a `kind` discriminator (`tool`/`approval`/`system`) stored as a prefix-tagged `kind:<value>` entry in `tags_json`. A new `GET /api/workspaces/:id/status/summary` endpoint aggregates counters. The MiniApp `tabs/Status.tsx` is rewritten to render a horizontal `StatusDashboard` plus a virtualised `StatusFeed`, driven by two new hooks (`useStatusSummary`, `useStatusFeed`) and reacting to the existing `status_event` WS channel.

**Tech Stack:** TypeScript, Bun (daemon), Hono (HTTP), bun:sqlite, React 18 + Vite + react-virtuoso (miniapp), Vitest (miniapp tests), bun:test (daemon tests). Spec: `docs/superpowers/specs/2026-04-19-miniapp-status-page-design.md`.

---

## File Structure

### Shared package (`packages/shared/src`)
- **Modify** `status.ts` — add `kind?: StatusEventKind` to `StatusEventInput`/`StatusEventRecord`; export `StatusEventKind` type.
- **Modify** `protocol.ts` — add `StatusSummary` interface.
- **Modify** `index.ts` — re-export `StatusEventKind`, `StatusSummary`.

### Daemon package (`packages/daemon/src`)
- **Create** `status-emit.ts` — pure helper `emitAutoStatus(repo, hub, wsId, input)` that encodes `kind` into `tags` and writes+broadcasts.
- **Create** `http/routes-status-summary.ts` — new Hono sub-router for `GET /workspaces/:id/status/summary`.
- **Modify** `ws/routes.ts` — auto-emit tool start/done/error and MCP connect/disconnect.
- **Modify** `approvals.ts` — auto-emit approval created/approved/denied/timeout.
- **Modify** `index.ts` — auto-emit tunnel ready for default workspace; track `tunnelStartedAt` in memory and expose via summary route.
- **Modify** `http/server.ts` — mount summary route; thread new deps.
- **Modify** `db/status-events.ts` — make `toRecord` pull `kind` out of `tags` (strip the `kind:` prefix tag, expose as field).

### Daemon tests (`packages/daemon/tests`)
- **Create** `status-emit.test.ts` — unit test for the helper (encodes kind, calls repo.insert, calls hub.broadcastStatus).
- **Create** `status-auto-emit-tools.test.ts` — integration: WS `reply` produces one `start` + one `done` row with matching correlation_id and `kind:"tool"`.
- **Create** `status-auto-emit-approvals.test.ts` — integration: ApprovalsService create + resolve produces two `kind:"approval"` rows.
- **Create** `http-status-summary.test.ts` — HTTP integration for the new endpoint.
- **Modify** `e2e-smoke.test.ts` — update expected status row count after MCP `reply`.

### MiniApp package (`packages/miniapp/src`)
- **Create** `ui/StatusCard.tsx` — chip-style card primitive.
- **Create** `ui/StatusDashboard.tsx` — horizontal strip of 5 cards.
- **Create** `ui/StatusFeed.tsx` — Virtuoso-backed flat list.
- **Create** `ui/StatusFeedItem.tsx` — one row with tap-to-expand.
- **Create** `chat/hooks/useStatusSummary.ts` — fetch + poll + WS-triggered refresh.
- **Create** `chat/hooks/useStatusFeed.ts` — fetch + WS prepend.
- **Modify** `lib/api.ts` — add `statusSummary(wsId)` prototype extension.
- **Modify** `tabs/Status.tsx` — full rewrite using hooks + new UI.

### MiniApp tests (`packages/miniapp/src/...`)
- **Create** `ui/StatusCard.test.tsx`
- **Create** `ui/StatusDashboard.test.tsx`
- **Create** `ui/StatusFeedItem.test.tsx`
- **Create** `chat/hooks/useStatusFeed.test.ts`

---

## Tasks

### Task 1: Shared types — `StatusEventKind` and `StatusSummary`

**Files:**
- Modify: `packages/shared/src/status.ts`
- Modify: `packages/shared/src/protocol.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Extend `status.ts` with the kind discriminator**

Replace the full contents of `packages/shared/src/status.ts` with:

```ts
export type StatusPhase = "start" | "progress" | "waiting" | "done" | "error";
export type StatusEventKind = "tool" | "approval" | "system";

export interface StatusEventInput {
  phase: StatusPhase;
  title: string;
  detail?: string;
  progress?: number;          // 0..1
  tags?: string[];
  correlation_id?: string;
  agent?: string;             // default "main"
  parent_agent?: string;
  kind?: StatusEventKind;     // NEW — auto-emitted events set this; absent = Claude-authored
}

export interface StatusEventRecord extends StatusEventInput {
  id: number;
  workspace_id: string;
  agent: string;              // резолвится в "main" при сохранении
  created_at: number;         // epoch ms
}
```

- [ ] **Step 2: Add `StatusSummary` to `protocol.ts`**

Append at the end of `packages/shared/src/protocol.ts` (after the `DaemonToMiniMsg` export):

```ts
export interface StatusSummary {
  approvals_pending: number;
  mcp_online: boolean;
  mcp_last_seen: number | null;       // epoch ms
  tunnel_provider: string | null;
  tunnel_url: string | null;
  tunnel_started_at: number | null;   // epoch ms, best-effort (in-memory at daemon)
  last_event_at: number | null;
  tools_24h: number;
}
```

- [ ] **Step 3: Re-export from `index.ts`**

Check `packages/shared/src/index.ts` and ensure these exports exist. Grep the file for `StatusEventKind`; if missing, add to the existing re-export line for `./status`:

```ts
export type { StatusPhase, StatusEventKind, StatusEventInput, StatusEventRecord } from "./status";
```

And for `StatusSummary`, add to the existing re-export of `./protocol`. If `index.ts` currently does `export * from "./protocol";` nothing more is needed.

- [ ] **Step 4: Typecheck shared package**

Run: `cd packages/shared && bun run --cwd ../.. typecheck` (or `bunx tsc --noEmit` if there is a tsconfig). Or from repo root: `bun run typecheck`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/status.ts packages/shared/src/protocol.ts packages/shared/src/index.ts
git commit -m "feat(shared): add StatusEventKind discriminator + StatusSummary type"
```

---

### Task 2: `emitAutoStatus` helper with kind-as-tag encoding

**Files:**
- Create: `packages/daemon/src/status-emit.ts`
- Test: `packages/daemon/tests/status-emit.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/status-emit.test.ts`:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/status-emit.test.ts`
Expected: FAIL with "Cannot find module '../src/status-emit'".

- [ ] **Step 3: Implement the helper**

Create `packages/daemon/src/status-emit.ts`:

```ts
import type { StatusEventInput, StatusEventRecord } from "@mcp-tg/shared";
import type { StatusEventsRepo } from "./db/status-events";
import type { WsHub } from "./ws/hub";

export function emitAutoStatus(
  repo: StatusEventsRepo,
  hub: WsHub,
  workspaceId: string,
  input: StatusEventInput,
): StatusEventRecord {
  const { kind, tags, ...rest } = input;
  const mergedTags = kind ? [`kind:${kind}`, ...(tags ?? [])] : tags;
  const record = repo.insert(workspaceId, { ...rest, tags: mergedTags });
  hub.broadcastStatus(workspaceId, record);
  return record;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/status-emit.test.ts`
Expected: 3 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/status-emit.ts packages/daemon/tests/status-emit.test.ts
git commit -m "feat(daemon): emitAutoStatus helper encoding kind into tags_json"
```

---

### Task 3: `StatusEventsRepo.toRecord` exposes `kind` field

**Files:**
- Modify: `packages/daemon/src/db/status-events.ts`
- Test: `packages/daemon/tests/status-events-repo.test.ts` (existing)

- [ ] **Step 1: Write the failing test**

Open `packages/daemon/tests/status-events-repo.test.ts` and append:

```ts
test("toRecord exposes kind field when tags contains kind:<value>", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-k",
    name: "k",
    projectPath: "/k",
    sessionToken: "t",
  });
  const repo = new StatusEventsRepo(db);
  repo.insert("ws-k", {
    phase: "start",
    title: "tool-call",
    tags: ["kind:tool", "other"],
  });
  const rec = repo.listRecent("ws-k", 1)[0]!;
  expect(rec.kind).toBe("tool");
  expect(rec.tags).toEqual(["other"]);
});
```

(Grep the existing file for imports; if `WorkspacesRepo` / `runMigrations` are not imported, add them at the top. If the file does not already define `Database` etc., import them matching the other tests in the same file.)

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/status-events-repo.test.ts`
Expected: FAIL on `expect(rec.kind).toBe("tool")` — current `toRecord` does not populate `kind`.

- [ ] **Step 3: Update `toRecord` in `packages/daemon/src/db/status-events.ts`**

Replace the `toRecord` function body:

```ts
function toRecord(row: Row): StatusEventRecord {
  const allTags = row.tags_json ? (JSON.parse(row.tags_json) as string[]) : undefined;
  let kind: StatusEventRecord["kind"] = undefined;
  let tags: string[] | undefined = allTags;
  if (allTags) {
    const kindTag = allTags.find((t) => t.startsWith("kind:"));
    if (kindTag) {
      const v = kindTag.slice(5);
      if (v === "tool" || v === "approval" || v === "system") kind = v;
      tags = allTags.filter((t) => !t.startsWith("kind:"));
      if (tags.length === 0) tags = undefined;
    }
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    correlation_id: row.correlation_id ?? undefined,
    agent: row.agent,
    parent_agent: row.parent_agent ?? undefined,
    phase: row.phase,
    title: row.title,
    detail: row.detail ?? undefined,
    progress: row.progress ?? undefined,
    tags,
    kind,
    created_at: row.created_at,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/status-events-repo.test.ts`
Expected: all previously-passing tests still pass, new `toRecord exposes kind` passes.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/status-events.ts packages/daemon/tests/status-events-repo.test.ts
git commit -m "feat(daemon): surface StatusEventKind from tags_json on read"
```

---

### Task 4: Auto-emit tool start/done/error in WS routes

**Files:**
- Modify: `packages/daemon/src/ws/routes.ts`
- Test: `packages/daemon/tests/status-auto-emit-tools.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/status-auto-emit-tools.test.ts`:

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { WsHub } from "../src/ws/hub";
import { JwtService } from "../src/auth/jwt";
import { wsHandlers, type WsCtx } from "../src/ws/routes";

function fakeSocket(ctx: WsCtx): ServerWebSocket<WsCtx> {
  return {
    data: ctx,
    send: () => 1,
  } as unknown as ServerWebSocket<WsCtx>;
}

test("incoming tool call emits kind:tool start + done rows with shared correlation", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-a",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {};
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-a", sessionToken: "t" };
  await h.message(
    fakeSocket(ctx),
    JSON.stringify({
      type: "reply",
      payload: { chat_id: "1", text: "hi" },
      request_id: "r1",
    }),
  );
  const repo = new StatusEventsRepo(db);
  const events = repo.listRecent("ws-a", 10);
  expect(events.length).toBe(2);
  const phases = events.map((e) => e.phase).sort();
  expect(phases).toEqual(["done", "start"]);
  expect(events[0]!.kind).toBe("tool");
  expect(events[1]!.kind).toBe("tool");
  expect(events[0]!.correlation_id).toBe(events[1]!.correlation_id);
  const titles = events.map((e) => e.title);
  expect(titles).toContain("reply");
});

test("tool call rejection emits start + error", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-b",
    name: "b",
    projectPath: "/b",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {
    throw new Error("boom");
  };
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-b", sessionToken: "t" };
  await h.message(
    fakeSocket(ctx),
    JSON.stringify({
      type: "screenshot",
      payload: {},
      request_id: "r2",
    }),
  );
  const events = new StatusEventsRepo(db).listRecent("ws-b", 10);
  const phases = events.map((e) => e.phase).sort();
  expect(phases).toEqual(["error", "start"]);
  const errEv = events.find((e) => e.phase === "error")!;
  expect(errEv.detail).toContain("boom");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/status-auto-emit-tools.test.ts`
Expected: FAIL — `events.length` is 0.

- [ ] **Step 3: Update `packages/daemon/src/ws/routes.ts`**

Add at the top (after existing imports):

```ts
import { randomUUID } from "node:crypto";
import { emitAutoStatus } from "../status-emit";
```

Replace the `async message` handler body (the one starting at the current `message` key) with:

```ts
async message(socket: ServerWebSocket<WsCtx>, data: string | Buffer) {
  const ctx = socket.data;
  if (ctx.kind !== "mcp") return;
  const msg = JSON.parse(String(data)) as McpToDaemonMsg;
  if (msg.type === "status") {
    const record = st.insert(ctx.workspaceId, msg.payload);
    deps.hub.broadcastStatus(ctx.workspaceId, record);
    recordStatusAsToolEvent(teRepo, ctx.workspaceId, msg.payload);
    return;
  }
  if (
    msg.type === "reply" ||
    msg.type === "edit_message" ||
    msg.type === "react" ||
    msg.type === "download_attachment" ||
    msg.type === "screenshot" ||
    msg.type === "list_monitors"
  ) {
    const correlationId = randomUUID();
    const startedAt = Date.now();
    emitAutoStatus(st, deps.hub, ctx.workspaceId, {
      kind: "tool",
      phase: "start",
      title: msg.type,
      detail: summariseToolArgs(msg),
      correlation_id: correlationId,
    });
    try {
      await deps.onToolCall(ctx.workspaceId, msg);
      emitAutoStatus(st, deps.hub, ctx.workspaceId, {
        kind: "tool",
        phase: "done",
        title: msg.type,
        correlation_id: correlationId,
        detail: `${Date.now() - startedAt}ms`,
      });
    } catch (e) {
      emitAutoStatus(st, deps.hub, ctx.workspaceId, {
        kind: "tool",
        phase: "error",
        title: msg.type,
        correlation_id: correlationId,
        detail: String(e instanceof Error ? e.message : e),
      });
      throw e;
    }
  }
},
```

Add this helper near the top of the file (after `recordStatusAsToolEvent`):

```ts
function summariseToolArgs(msg: McpToDaemonMsg): string | undefined {
  if (msg.type === "reply") {
    const text = msg.payload.text ?? "";
    return `chat=${msg.payload.chat_id} text=${text.slice(0, 40)}${text.length > 40 ? "…" : ""}`;
  }
  if (msg.type === "edit_message") return `chat=${msg.payload.chat_id} id=${msg.payload.message_id}`;
  if (msg.type === "react") return `chat=${msg.payload.chat_id} ${msg.payload.emoji}`;
  if (msg.type === "download_attachment") return `file=${msg.payload.file_id}`;
  if (msg.type === "screenshot") return msg.payload.monitor ? `monitor=${msg.payload.monitor}` : undefined;
  return undefined;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/status-auto-emit-tools.test.ts`
Expected: both tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/ws/routes.ts packages/daemon/tests/status-auto-emit-tools.test.ts
git commit -m "feat(daemon): auto-emit status_event tool start/done/error around onToolCall"
```

---

### Task 5: Auto-emit MCP connect / disconnect system events

**Files:**
- Modify: `packages/daemon/src/ws/routes.ts`
- Test: `packages/daemon/tests/status-auto-emit-tools.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `packages/daemon/tests/status-auto-emit-tools.test.ts`:

```ts
test("MCP open and close emit kind:system events", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-c",
    name: "c",
    projectPath: "/c",
    sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const onToolCall = async (): Promise<void> => {};
  const h = wsHandlers({ db, hub, jwt, onToolCall });
  const ctx: WsCtx = { kind: "mcp", workspaceId: "ws-c", sessionToken: "t" };
  const sock = fakeSocket(ctx);
  h.open(sock);
  h.close(sock);
  const events = new StatusEventsRepo(db).listRecent("ws-c", 10);
  const systemEvents = events.filter((e) => e.kind === "system");
  expect(systemEvents.length).toBe(2);
  const titles = systemEvents.map((e) => e.title).sort();
  expect(titles).toEqual(["MCP connected", "MCP disconnected"]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/status-auto-emit-tools.test.ts -t "MCP open and close"`
Expected: FAIL — 0 system events.

- [ ] **Step 3: Update `open` and `close` handlers in `ws/routes.ts`**

Inside the `open` handler, after `socket.send(JSON.stringify(ack));` but still inside the `if (ctx.kind === "mcp")` block, add:

```ts
emitAutoStatus(st, deps.hub, ctx.workspaceId, {
  kind: "system",
  phase: "start",
  title: "MCP connected",
});
```

Inside the `close` handler, inside `if (ctx.kind === "mcp")` block after `ws.markOffline(ctx.workspaceId);`, add:

```ts
emitAutoStatus(st, deps.hub, ctx.workspaceId, {
  kind: "system",
  phase: "done",
  title: "MCP disconnected",
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test packages/daemon/tests/status-auto-emit-tools.test.ts`
Expected: all tests in the file pass.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/ws/routes.ts packages/daemon/tests/status-auto-emit-tools.test.ts
git commit -m "feat(daemon): emit kind:system status events on MCP connect/disconnect"
```

---

### Task 6: Auto-emit approval lifecycle events

**Files:**
- Modify: `packages/daemon/src/approvals.ts`
- Test: `packages/daemon/tests/status-auto-emit-approvals.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/status-auto-emit-approvals.test.ts`:

```ts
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

test("approval create emits kind:approval start row", async () => {
  const { db, svc } = setup();
  const p = svc.request({ tool_name: "Bash", tool_input: "ls", cwd: "/a" });
  // allow microtask to flush the create path
  await new Promise((r) => setTimeout(r, 0));
  svc.decideExternal(
    Array.from((svc as any).pending.keys())[0]!,
    "allow",
  );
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
  svc.decideExternal(Array.from((svc as any).pending.keys())[0]!, "deny");
  await p;
  const events = new StatusEventsRepo(db).listRecent("ws-1", 10);
  const approvalEvents = events.filter((e) => e.kind === "approval");
  const phases = approvalEvents.map((e) => e.phase).sort();
  expect(phases).toEqual(["error", "start"]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/status-auto-emit-approvals.test.ts`
Expected: FAIL — constructor doesn't accept `statusEvents`.

- [ ] **Step 3: Update `packages/daemon/src/approvals.ts`**

Add to imports:

```ts
import { emitAutoStatus } from "./status-emit";
import type { StatusEventsRepo } from "./db/status-events";
```

Extend `ApprovalsDeps`:

```ts
export interface ApprovalsDeps {
  cfg: ConfigRepo;
  allow: ToolAllowlistRepo;
  approvals: ApprovalsRepo;
  workspaces: WorkspacesRepo;
  api: Api;
  approvalChatId: () => string | null;
  hub: WsHub;
  statusEvents?: StatusEventsRepo;   // NEW, optional for backwards compat in tests
}
```

Add a private helper on the class:

```ts
private emitApproval(
  id: string,
  phase: "start" | "done" | "error",
  title: string,
  detail?: string,
): void {
  if (!this.deps.statusEvents) return;
  const wsId = this.deps.cfg.get("default_workspace");
  if (!wsId) return;
  emitAutoStatus(this.deps.statusEvents, this.deps.hub, wsId, {
    kind: "approval",
    phase,
    title,
    detail,
    correlation_id: id,
  });
}
```

Emit hooks:
- In `request(...)`, **immediately after** `this.deps.approvals.create({ id, ... });` add:
  ```ts
  this.emitApproval(id, "start", req.tool_name, req.cwd ?? undefined);
  ```
- In `request(...)`, **inside the timeout branch** (after `this.deps.approvals.resolve(id, "timeout");` before broadcastApproval) add:
  ```ts
  this.emitApproval(id, "error", "timeout");
  ```
- After the `editFinal` call at the bottom (after `await this.editFinal(...)` and before `return { decision, via: "telegram" };`):
  ```ts
  this.emitApproval(id, decision === "allow" ? "done" : "error", decision === "allow" ? "approved" : "denied");
  ```
- In `handleCallback(...)`, after `this.deps.approvals.resolve(id, decision);` add:
  ```ts
  this.emitApproval(id, decision === "allow" ? "done" : "error", decision === "allow" ? "approved" : "denied");
  ```
- In `decideExternal(...)`, after `this.deps.approvals.resolve(id, decision);` add:
  ```ts
  this.emitApproval(id, decision === "allow" ? "done" : "error", decision === "allow" ? "approved" : "denied");
  ```

- [ ] **Step 4: Wire `statusEvents` in `packages/daemon/src/index.ts`**

Find the `new ApprovalsService({ ... })` construction site in `index.ts`. Add `statusEvents: new StatusEventsRepo(db)` (or reuse the existing one if already constructed) to the deps object. If `StatusEventsRepo` is not already imported in `index.ts`, add `import { StatusEventsRepo } from "./db/status-events";`.

- [ ] **Step 5: Run tests**

Run: `bun test packages/daemon/tests/status-auto-emit-approvals.test.ts`
Expected: both tests pass.

Run: `bun test packages/daemon/tests/`
Expected: all previous tests still pass.

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/approvals.ts packages/daemon/src/index.ts packages/daemon/tests/status-auto-emit-approvals.test.ts
git commit -m "feat(daemon): auto-emit status events on approval lifecycle"
```

---

### Task 7: Track tunnel start time and auto-emit tunnel-ready event

**Files:**
- Modify: `packages/daemon/src/index.ts`

- [ ] **Step 1: Add in-memory tunnel state**

Near the top-level of `packages/daemon/src/index.ts`, after constructing `cfg`, `hub`, `st` (StatusEventsRepo) but before the tunnel block, add:

```ts
const tunnelState: { url: string | null; startedAt: number | null } = {
  url: cfg.get("tunnel_url") ?? null,
  startedAt: null,
};
```

Locate the two places `setMiniAppUrl` is called (on initial tunnel start and in the tunnel manager's `onChange`). In each, after `cfg.set("tunnel_url", url)` and after the successful `setMiniAppUrl`, add:

```ts
tunnelState.url = url;
tunnelState.startedAt = Date.now();
const defaultWs = cfg.get("default_workspace");
if (defaultWs) {
  emitAutoStatus(st, hub, defaultWs, {
    kind: "system",
    phase: "done",
    title: "Tunnel ready",
    detail: url,
  });
}
```

Add these imports to `index.ts` if not already present:

```ts
import { StatusEventsRepo } from "./db/status-events";
import { emitAutoStatus } from "./status-emit";
```

And construct `st` alongside other repos:

```ts
const st = new StatusEventsRepo(db);
```

(If `st` already exists in this file under a different name, reuse it — do not double-declare.)

- [ ] **Step 2: Export `tunnelState` for the summary route**

Still in `index.ts`, thread `tunnelState` into `buildHttpApp` by adding `tunnelState` to the deps object passed to `buildHttpApp({ ... })`. Extend the `HttpAppDeps` interface in `packages/daemon/src/http/server.ts` with:

```ts
tunnelState: { url: string | null; startedAt: number | null };
```

- [ ] **Step 3: Typecheck**

Run: `bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/daemon/src/index.ts packages/daemon/src/http/server.ts
git commit -m "feat(daemon): track tunnel start time and emit kind:system tunnel-ready"
```

---

### Task 8: Status summary HTTP route

**Files:**
- Create: `packages/daemon/src/http/routes-status-summary.ts`
- Modify: `packages/daemon/src/http/server.ts`
- Test: `packages/daemon/tests/http-status-summary.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/http-status-summary.test.ts`:

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { ApprovalsRepo } from "../src/db/approvals";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { MessagesRepo } from "../src/db/messages";
import { JwtService } from "../src/auth/jwt";
import { PairingService } from "../src/pairing";
import { ChatDispatcher } from "../src/chat/dispatcher";
import { WsHub } from "../src/ws/hub";
import { UploadsService } from "../src/uploads";
import { buildHttpApp } from "../src/http/server";

async function setup(opts: { lastSeenOffsetMs?: number } = {}) {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  allow.add({ userId: 1, role: "owner" });
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({
    id: "ws-1",
    name: "a",
    projectPath: "/a",
    sessionToken: "t",
  });
  cfg.set("default_workspace", "ws-1");
  cfg.set("tunnel_provider", "tuna");
  cfg.set("tunnel_url", "https://x.tuna.am");
  if (opts.lastSeenOffsetMs != null) {
    db.run("UPDATE workspaces SET last_seen_at = ? WHERE id = ?", [
      Date.now() - opts.lastSeenOffsetMs,
      "ws-1",
    ]);
  }
  // two approvals: one pending, one resolved
  const ar = new ApprovalsRepo(db);
  ar.create({ id: "a1", tool_name: "Bash", tool_input_json: "x", session_id: null, created_at: Date.now() });
  ar.create({ id: "a2", tool_name: "Bash", tool_input_json: "x", session_id: null, created_at: Date.now() });
  ar.resolve("a2", "allow");
  // three tool events within 24h, one outside
  const st = new StatusEventsRepo(db);
  st.insert("ws-1", { phase: "start", title: "reply", tags: ["kind:tool"] });
  st.insert("ws-1", { phase: "done", title: "reply", tags: ["kind:tool"] });
  st.insert("ws-1", { phase: "start", title: "react", tags: ["kind:tool"] });
  // older than 24h — insert then backdate
  st.insert("ws-1", { phase: "start", title: "old", tags: ["kind:tool"] });
  db.run(
    "UPDATE status_events SET created_at = ? WHERE title = 'old'",
    [Date.now() - 25 * 3600_000],
  );
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const token = await jwt.sign({ user_id: 1, role: "owner" });
  const app = buildHttpApp({
    db,
    jwt,
    botToken: "1:tok",
    miniappDir: "/tmp",
    pairing: new PairingService(allow, cfg),
    allow,
    cfg,
    adminToken: "test-admin",
    dispatcher: new ChatDispatcher({ messages: new MessagesRepo(db), hub: new WsHub() }),
    sendToWorkspace: async () => true,
    uploads: new UploadsService({ db, dir: "/tmp/up-test", maxBytes: 1024 }),
    tunnelState: { url: "https://x.tuna.am", startedAt: 1_700_000_000_000 },
  });
  return { app, token };
}

test("summary: counts, tunnel, online flag based on last_seen", async () => {
  const { app, token } = await setup({ lastSeenOffsetMs: 10_000 });
  const res = await app.request("/api/workspaces/ws-1/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as Record<string, unknown>;
  expect(j.approvals_pending).toBe(1);
  expect(j.mcp_online).toBe(true);
  expect(j.tunnel_url).toBe("https://x.tuna.am");
  expect(j.tunnel_provider).toBe("tuna");
  expect(j.tunnel_started_at).toBe(1_700_000_000_000);
  expect(j.tools_24h).toBe(3);
  expect(typeof j.last_event_at).toBe("number");
});

test("summary: mcp_online false when last_seen older than 60s", async () => {
  const { app, token } = await setup({ lastSeenOffsetMs: 120_000 });
  const res = await app.request("/api/workspaces/ws-1/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  const j = (await res.json()) as Record<string, unknown>;
  expect(j.mcp_online).toBe(false);
});

test("summary: 404 for unknown workspace", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/nope/status/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(404);
});

test("summary: 401 without token", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/status/summary");
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/daemon/tests/http-status-summary.test.ts`
Expected: FAIL — route not registered, 404 on all calls.

- [ ] **Step 3: Implement the route**

Create `packages/daemon/src/http/routes-status-summary.ts`:

```ts
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { WorkspacesRepo } from "../db/workspaces";
import { ConfigRepo } from "../db/config";
import { StatusEventsRepo } from "../db/status-events";
import { jwtAuth } from "./middleware";
import type { JwtService } from "../auth/jwt";
import type { StatusSummary } from "@mcp-tg/shared";

const MCP_ONLINE_WINDOW_MS = 60_000;
const TOOLS_WINDOW_MS = 24 * 3600_000;

export interface StatusSummaryDeps {
  db: Database;
  jwt: JwtService;
  tunnelState: { url: string | null; startedAt: number | null };
}

export function statusSummaryRoutes(deps: StatusSummaryDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));
  const ws = new WorkspacesRepo(deps.db);
  const cfg = new ConfigRepo(deps.db);
  const st = new StatusEventsRepo(deps.db);

  r.get("/workspaces/:id/status/summary", (c) => {
    const id = c.req.param("id");
    const workspace = ws.getById(id);
    if (!workspace) return c.json({ error: "not found" }, 404);

    const now = Date.now();
    const approvalsPending = (
      deps.db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM approvals WHERE decision IS NULL",
        )
        .get() ?? { n: 0 }
    ).n;
    const tools24h = (
      deps.db
        .query<{ n: number }, [string, number]>(
          "SELECT COUNT(*) AS n FROM status_events WHERE workspace_id = ? AND created_at >= ? AND tags_json LIKE '%\"kind:tool\"%'",
        )
        .get(id, now - TOOLS_WINDOW_MS) ?? { n: 0 }
    ).n;
    const lastEvent = deps.db
      .query<{ created_at: number }, [string]>(
        "SELECT created_at FROM status_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(id);

    const body: StatusSummary = {
      approvals_pending: approvalsPending,
      mcp_online: workspace.online && now - workspace.last_seen_at <= MCP_ONLINE_WINDOW_MS,
      mcp_last_seen: workspace.last_seen_at || null,
      tunnel_provider: cfg.get("tunnel_provider") ?? null,
      tunnel_url: deps.tunnelState.url ?? cfg.get("tunnel_url") ?? null,
      tunnel_started_at: deps.tunnelState.startedAt,
      last_event_at: lastEvent?.created_at ?? null,
      tools_24h: tools24h,
    };
    return c.json(body);
  });

  return r;
}
```

- [ ] **Step 4: Mount the route in `server.ts`**

In `packages/daemon/src/http/server.ts`, add import:

```ts
import { statusSummaryRoutes } from "./routes-status-summary";
```

Inside `buildHttpApp`, after the existing `app.route("/api", workspacesRoutes(...))` line, add:

```ts
app.route(
  "/api",
  statusSummaryRoutes({
    db: deps.db,
    jwt: deps.jwt,
    tunnelState: deps.tunnelState,
  }),
);
```

- [ ] **Step 5: Run tests**

Run: `bun test packages/daemon/tests/http-status-summary.test.ts`
Expected: all four tests pass.

Run: `bun test packages/daemon/tests/`
Expected: full suite green.

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/http/routes-status-summary.ts packages/daemon/src/http/server.ts packages/daemon/tests/http-status-summary.test.ts
git commit -m "feat(daemon): GET /api/workspaces/:id/status/summary"
```

---

### Task 9: Update e2e-smoke expectations

**Files:**
- Modify: `packages/daemon/tests/e2e-smoke.test.ts`

- [ ] **Step 1: Read current assertions**

Run: `bun test packages/daemon/tests/e2e-smoke.test.ts`

If it fails (because auto-emitted status events now inflate counts), inspect the test with `grep -n status_events packages/daemon/tests/e2e-smoke.test.ts` and adjust the specific count assertion. If it already passes, skip to commit.

- [ ] **Step 2: Adjust assertions**

Replace any `expect(rows.length).toBe(N)` assertion about `status_events` with the realistic post-change value (auto-emission adds 1 `tool:start` + 1 `tool:done` per tool call, plus 1 `system:start` on MCP open; if the test closes, add `system:done` too). If the test asserts a single Claude-authored status, filter to `kind !== "tool" && kind !== "system"`.

- [ ] **Step 3: Run tests**

Run: `bun test packages/daemon/tests/e2e-smoke.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit** (skip if nothing changed)

```bash
git add packages/daemon/tests/e2e-smoke.test.ts
git commit -m "test(daemon): update e2e-smoke for auto-emitted status events"
```

---

### Task 10: `ApiClient.statusSummary` on the miniapp

**Files:**
- Modify: `packages/miniapp/src/lib/api.ts`

- [ ] **Step 1: Extend the prototype declaration**

In `packages/miniapp/src/lib/api.ts`, add `StatusSummary` to the top-level import from `@mcp-tg/shared`:

```ts
import type {
  AuthResponse,
  WorkspaceStatusResponse,
  WorkspaceSummary,
  ChatPage,
  ChatAttachment,
  ApprovalPrompt,
  StatusSummary,
} from "@mcp-tg/shared";
```

Inside the `declare module "./api" { interface ApiClient { ... } }` block, add:

```ts
statusSummary(workspaceId: string): Promise<StatusSummary>;
```

Below the existing prototype assignments, add:

```ts
ApiClient.prototype.statusSummary = async function (workspaceId) {
  const r = await fetch(
    `${this.baseUrl}/api/workspaces/${workspaceId}/status/summary`,
    { headers: { authorization: `Bearer ${this.getToken() ?? ""}` } },
  );
  if (!r.ok) throw new Error(`summary: ${r.status}`);
  return (await r.json()) as StatusSummary;
};
```

- [ ] **Step 2: Typecheck**

Run: `cd packages/miniapp && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/miniapp/src/lib/api.ts
git commit -m "feat(miniapp): ApiClient.statusSummary for status dashboard"
```

---

### Task 11: `useStatusSummary` hook

**Files:**
- Create: `packages/miniapp/src/chat/hooks/useStatusSummary.ts`

- [ ] **Step 1: Implement the hook**

Create `packages/miniapp/src/chat/hooks/useStatusSummary.ts`:

```ts
import { useEffect, useState, useCallback, useRef } from "react";
import type { StatusSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

const POLL_MS = 15_000;

export function useStatusSummary(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { summary: StatusSummary | null; error: string | null; refresh: () => void } {
  const [summary, setSummary] = useState<StatusSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(true);

  const refresh = useCallback(() => {
    if (!workspaceId) return;
    api
      .statusSummary(workspaceId)
      .then((s) => {
        if (!activeRef.current) return;
        setSummary(s);
        setError(null);
      })
      .catch((e) => {
        if (!activeRef.current) return;
        setError(String(e instanceof Error ? e.message : e));
      });
  }, [api, workspaceId]);

  useEffect(() => {
    activeRef.current = true;
    if (!workspaceId) return;
    refresh();
    const t = setInterval(refresh, POLL_MS);
    const off = live.onMessage((m) => {
      if (
        (m.type === "status_event" && m.workspace_id === workspaceId) ||
        m.type === "workspace_update" ||
        m.type === "tunnel_url_changed"
      ) {
        refresh();
      }
    });
    return () => {
      activeRef.current = false;
      clearInterval(t);
      off();
    };
  }, [live, workspaceId, refresh]);

  return { summary, error, refresh };
}
```

- [ ] **Step 2: Typecheck**

Run: `cd packages/miniapp && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/miniapp/src/chat/hooks/useStatusSummary.ts
git commit -m "feat(miniapp): useStatusSummary hook with poll + ws refresh"
```

---

### Task 12: `useStatusFeed` hook

**Files:**
- Create: `packages/miniapp/src/chat/hooks/useStatusFeed.ts`
- Test: `packages/miniapp/src/chat/hooks/useStatusFeed.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/miniapp/src/chat/hooks/useStatusFeed.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { StatusEventRecord } from "@mcp-tg/shared";
import { useStatusFeed } from "./useStatusFeed";

function makeEvent(over: Partial<StatusEventRecord>): StatusEventRecord {
  return {
    id: 1,
    workspace_id: "ws-1",
    agent: "main",
    phase: "start",
    title: "t",
    created_at: Date.now(),
    ...over,
  };
}

function fakeApi() {
  const calls: string[] = [];
  const seed: StatusEventRecord[] = [makeEvent({ id: 1, title: "a" })];
  return {
    calls,
    api: {
      status: async (id: string) => {
        calls.push(id);
        return { workspace: { id } as any, events: seed };
      },
    } as any,
  };
}

function fakeLive() {
  const listeners: Array<(m: any) => void> = [];
  return {
    live: {
      onMessage: (fn: (m: any) => void) => {
        listeners.push(fn);
        return () => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        };
      },
      push: (m: any) => listeners.forEach((fn) => fn(m)),
    } as any,
    listeners,
  };
}

describe("useStatusFeed", () => {
  it("loads initial events and prepends WS events", async () => {
    const { api } = fakeApi();
    const { live } = fakeLive();
    const { result } = renderHook(() =>
      useStatusFeed(api, live, "ws-1"),
    );
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      (live as any).push({
        type: "status_event",
        workspace_id: "ws-1",
        event: makeEvent({ id: 2, title: "b" }),
      });
    });
    expect(result.current.events[0]!.title).toBe("b");
    expect(result.current.events[1]!.title).toBe("a");
  });

  it("ignores events for a different workspace", async () => {
    const { api } = fakeApi();
    const { live } = fakeLive();
    const { result } = renderHook(() =>
      useStatusFeed(api, live, "ws-1"),
    );
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      (live as any).push({
        type: "status_event",
        workspace_id: "other",
        event: makeEvent({ id: 99, title: "no" }),
      });
    });
    expect(result.current.events.map((e: StatusEventRecord) => e.title)).toEqual([
      "a",
    ]);
  });

  it("caps length at 200", async () => {
    const { api } = fakeApi();
    const { live } = fakeLive();
    const { result } = renderHook(() => useStatusFeed(api, live, "ws-1"));
    await waitFor(() => expect(result.current.events.length).toBe(1));
    act(() => {
      for (let i = 2; i <= 220; i++) {
        (live as any).push({
          type: "status_event",
          workspace_id: "ws-1",
          event: makeEvent({ id: i, title: `t${i}` }),
        });
      }
    });
    expect(result.current.events.length).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/miniapp && bun run test -- useStatusFeed`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the hook**

Create `packages/miniapp/src/chat/hooks/useStatusFeed.ts`:

```ts
import { useEffect, useState } from "react";
import type { StatusEventRecord } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

const CAP = 200;

export function useStatusFeed(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { events: StatusEventRecord[]; loading: boolean; error: string | null } {
  const [events, setEvents] = useState<StatusEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) {
      setEvents([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .status(workspaceId)
      .then((r) => {
        if (cancelled) return;
        setEvents(r.events);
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
      if (m.type === "status_event" && m.workspace_id === workspaceId) {
        setEvents((prev) => [m.event, ...prev].slice(0, CAP));
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { events, loading, error };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/miniapp && bun run test -- useStatusFeed`
Expected: 3 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/chat/hooks/useStatusFeed.ts packages/miniapp/src/chat/hooks/useStatusFeed.test.ts
git commit -m "feat(miniapp): useStatusFeed hook with WS prepend + cap 200"
```

---

### Task 13: `StatusCard` primitive

**Files:**
- Create: `packages/miniapp/src/ui/StatusCard.tsx`
- Test: `packages/miniapp/src/ui/StatusCard.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `packages/miniapp/src/ui/StatusCard.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusCard } from "./StatusCard";
import type { ChatTheme } from "../lib/theme";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

describe("StatusCard", () => {
  it("renders label, value, secondary", () => {
    render(
      <StatusCard theme={theme} label="Approvals" value="3" secondary="ждут" />,
    );
    expect(screen.getByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("ждут")).toBeInTheDocument();
  });

  it("calls onClick when clickable", () => {
    const fn = vi.fn();
    render(
      <StatusCard theme={theme} label="Tunnel" value="tuna" onClick={fn} />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(fn).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/miniapp && bun run test -- StatusCard`
Expected: FAIL.

- [ ] **Step 3: Implement the component**

Create `packages/miniapp/src/ui/StatusCard.tsx`:

```tsx
import type { ChatTheme } from "../lib/theme";

export interface StatusCardProps {
  theme: ChatTheme;
  label: string;
  value: string;
  secondary?: string;
  tone?: "neutral" | "accent" | "warn" | "danger";
  onClick?: () => void;
}

export function StatusCard({
  theme,
  label,
  value,
  secondary,
  tone = "neutral",
  onClick,
}: StatusCardProps): JSX.Element {
  const valueColor =
    tone === "danger"
      ? theme.danger
      : tone === "accent"
        ? theme.accent
        : theme.text;
  const bg = tone === "warn" ? "rgba(255,176,32,0.12)" : "transparent";
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      style={{
        minWidth: 132,
        flex: "0 0 auto",
        textAlign: "left",
        padding: "10px 12px",
        border: `1px solid ${theme.border}`,
        borderRadius: 14,
        background: bg,
        color: theme.text,
        cursor: onClick ? "pointer" : "default",
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <span style={{ fontSize: 11, color: theme.textMuted, letterSpacing: 0.2 }}>
        {label}
      </span>
      <span style={{ fontSize: 18, fontWeight: 600, color: valueColor }}>
        {value}
      </span>
      {secondary && (
        <span style={{ fontSize: 11, color: theme.textMuted }}>{secondary}</span>
      )}
    </Tag>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/miniapp && bun run test -- StatusCard`
Expected: 2 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/ui/StatusCard.tsx packages/miniapp/src/ui/StatusCard.test.tsx
git commit -m "feat(miniapp): StatusCard chip primitive"
```

---

### Task 14: `StatusDashboard` — 5 cards

**Files:**
- Create: `packages/miniapp/src/ui/StatusDashboard.tsx`
- Test: `packages/miniapp/src/ui/StatusDashboard.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `packages/miniapp/src/ui/StatusDashboard.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusDashboard } from "./StatusDashboard";
import type { ChatTheme } from "../lib/theme";
import type { StatusSummary } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const full: StatusSummary = {
  approvals_pending: 2,
  mcp_online: true,
  mcp_last_seen: Date.now() - 5_000,
  tunnel_provider: "tuna",
  tunnel_url: "https://abc-host.tuna.am",
  tunnel_started_at: Date.now() - 120_000,
  last_event_at: Date.now() - 2_000,
  tools_24h: 17,
};

describe("StatusDashboard", () => {
  it("renders all five cards with values", () => {
    render(<StatusDashboard theme={theme} summary={full} onApprovalsClick={() => {}} />);
    expect(screen.getByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("MCP")).toBeInTheDocument();
    expect(screen.getByText("online")).toBeInTheDocument();
    expect(screen.getByText("Tunnel")).toBeInTheDocument();
    expect(screen.getByText("tuna")).toBeInTheDocument();
    expect(screen.getByText("Last activity")).toBeInTheDocument();
    expect(screen.getByText("Tools 24h")).toBeInTheDocument();
    expect(screen.getByText("17")).toBeInTheDocument();
  });

  it("shows placeholders when summary is null", () => {
    render(<StatusDashboard theme={theme} summary={null} onApprovalsClick={() => {}} />);
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(5);
  });

  it("calls onApprovalsClick when approvals card clicked", () => {
    const fn = vi.fn();
    render(<StatusDashboard theme={theme} summary={full} onApprovalsClick={fn} />);
    fireEvent.click(screen.getByText("2").closest("button")!);
    expect(fn).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/miniapp && bun run test -- StatusDashboard`
Expected: FAIL.

- [ ] **Step 3: Implement the component**

Create `packages/miniapp/src/ui/StatusDashboard.tsx`:

```tsx
import type { ChatTheme } from "../lib/theme";
import type { StatusSummary } from "@mcp-tg/shared";
import { StatusCard } from "./StatusCard";

export interface StatusDashboardProps {
  theme: ChatTheme;
  summary: StatusSummary | null;
  onApprovalsClick: () => void;
}

function relTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 30_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function hostOf(url: string | null): string {
  if (!url) return "—";
  try {
    return new URL(url).host.split(".")[0] ?? url;
  } catch {
    return url;
  }
}

export function StatusDashboard({
  theme,
  summary,
  onApprovalsClick,
}: StatusDashboardProps): JSX.Element {
  const pending = summary?.approvals_pending ?? null;
  const online = summary?.mcp_online ?? false;
  const tunnelChangedRecently =
    summary?.tunnel_started_at != null &&
    Date.now() - summary.tunnel_started_at < 5 * 60_000;

  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        overflowX: "auto",
        padding: "10px 12px",
        borderBottom: `1px solid ${theme.border}`,
      }}
    >
      <StatusCard
        theme={theme}
        label="Approvals"
        value={pending == null ? "—" : String(pending)}
        secondary={pending && pending > 0 ? "ждут решения" : "нет заявок"}
        tone={pending && pending > 0 ? "warn" : "neutral"}
        onClick={pending && pending > 0 ? onApprovalsClick : undefined}
      />
      <StatusCard
        theme={theme}
        label="MCP"
        value={summary == null ? "—" : online ? "online" : "offline"}
        secondary={relTime(summary?.mcp_last_seen)}
        tone={online ? "accent" : "neutral"}
      />
      <StatusCard
        theme={theme}
        label="Tunnel"
        value={summary?.tunnel_provider ?? "—"}
        secondary={hostOf(summary?.tunnel_url ?? null)}
        tone={tunnelChangedRecently ? "accent" : "neutral"}
        onClick={
          summary?.tunnel_url
            ? () => {
                navigator.clipboard?.writeText(summary.tunnel_url!);
              }
            : undefined
        }
      />
      <StatusCard
        theme={theme}
        label="Last activity"
        value={relTime(summary?.last_event_at)}
        secondary={summary == null ? "—" : summary.last_event_at ? "" : "idle"}
      />
      <StatusCard
        theme={theme}
        label="Tools 24h"
        value={summary == null ? "—" : String(summary.tools_24h)}
        secondary="за 24ч"
      />
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/miniapp && bun run test -- StatusDashboard`
Expected: 3 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/ui/StatusDashboard.tsx packages/miniapp/src/ui/StatusDashboard.test.tsx
git commit -m "feat(miniapp): StatusDashboard 5-card strip"
```

---

### Task 15: `StatusFeedItem` — one row, tap-to-expand

**Files:**
- Create: `packages/miniapp/src/ui/StatusFeedItem.tsx`
- Test: `packages/miniapp/src/ui/StatusFeedItem.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `packages/miniapp/src/ui/StatusFeedItem.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusFeedItem } from "./StatusFeedItem";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const toolEvent: StatusEventRecord = {
  id: 1,
  workspace_id: "ws-1",
  agent: "main",
  phase: "done",
  kind: "tool",
  title: "reply",
  detail: "chat=1 text=hi",
  created_at: Date.now(),
};

describe("StatusFeedItem", () => {
  it("shows title and collapsed row by default", () => {
    render(<StatusFeedItem theme={theme} event={toolEvent} />);
    expect(screen.getByText("reply")).toBeInTheDocument();
    expect(screen.queryByText("chat=1 text=hi")).toBeNull();
  });

  it("expands on click to show detail", () => {
    render(<StatusFeedItem theme={theme} event={toolEvent} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("chat=1 text=hi")).toBeInTheDocument();
  });

  it("renders approval icon based on phase", () => {
    const appr: StatusEventRecord = {
      ...toolEvent,
      id: 2,
      kind: "approval",
      phase: "error",
      title: "denied",
      detail: undefined,
    };
    render(<StatusFeedItem theme={theme} event={appr} />);
    expect(screen.getByText("denied")).toBeInTheDocument();
    expect(screen.getByText("✗")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/miniapp && bun run test -- StatusFeedItem`
Expected: FAIL.

- [ ] **Step 3: Implement the component**

Create `packages/miniapp/src/ui/StatusFeedItem.tsx`:

```tsx
import { useState } from "react";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function iconFor(event: StatusEventRecord): string {
  if (event.kind === "approval") {
    if (event.phase === "done") return "✓";
    if (event.phase === "error") return "✗";
    return "⏳";
  }
  if (event.kind === "system") return "⚙";
  return "🛠";
}

export function StatusFeedItem({
  theme,
  event,
}: {
  theme: ChatTheme;
  event: StatusEventRecord;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const titleColor =
    event.phase === "error"
      ? theme.danger
      : event.phase === "start" && event.kind === "tool"
        ? theme.accent
        : theme.text;
  return (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      style={{
        width: "100%",
        textAlign: "left",
        background: "transparent",
        border: "none",
        borderBottom: `1px solid ${theme.border}`,
        padding: "10px 12px",
        color: theme.text,
        cursor: "pointer",
      }}
    >
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <span
          style={{
            width: 22,
            color: theme.textMuted,
            fontSize: 14,
            textAlign: "center",
          }}
        >
          {iconFor(event)}
        </span>
        <span
          style={{
            flex: 1,
            color: titleColor,
            fontSize: 13,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {event.title}
        </span>
        <span style={{ fontSize: 11, color: theme.textMuted }}>
          {formatTime(event.created_at)}
        </span>
      </div>
      {open && (
        <div
          style={{
            marginLeft: 32,
            marginTop: 6,
            fontSize: 12,
            color: theme.textMuted,
            whiteSpace: "pre-wrap",
            fontFamily: "ui-monospace, Menlo, monospace",
          }}
        >
          {event.detail && <div>{event.detail}</div>}
          {event.correlation_id && <div>cid: {event.correlation_id}</div>}
          {event.tags && event.tags.length > 0 && <div>tags: {event.tags.join(", ")}</div>}
        </div>
      )}
    </button>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/miniapp && bun run test -- StatusFeedItem`
Expected: 3 passing tests.

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/ui/StatusFeedItem.tsx packages/miniapp/src/ui/StatusFeedItem.test.tsx
git commit -m "feat(miniapp): StatusFeedItem row with tap-to-expand"
```

---

### Task 16: `StatusFeed` — Virtuoso flat list

**Files:**
- Create: `packages/miniapp/src/ui/StatusFeed.tsx`

- [ ] **Step 1: Implement the component**

Create `packages/miniapp/src/ui/StatusFeed.tsx`:

```tsx
import { forwardRef } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";
import { StatusFeedItem } from "./StatusFeedItem";

export interface StatusFeedProps {
  theme: ChatTheme;
  events: StatusEventRecord[];
  loading: boolean;
  onRetry?: () => void;
}

export const StatusFeed = forwardRef<VirtuosoHandle, StatusFeedProps>(
  function StatusFeed({ theme, events, loading, onRetry }, ref) {
    if (loading && events.length === 0) {
      return (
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
      );
    }
    if (events.length === 0) {
      return (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            color: theme.textMuted,
            fontSize: 13,
            padding: "40px 20px",
            textAlign: "center",
          }}
        >
          <div>
            Пока пусто. Активность появится, когда Claude что-то сделает в этом
            воркспейсе.
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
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
      <Virtuoso
        ref={ref}
        style={{ flex: 1, minHeight: 0 }}
        data={events}
        itemContent={(_idx, event) => (
          <StatusFeedItem theme={theme} event={event} />
        )}
      />
    );
  },
);
```

- [ ] **Step 2: Typecheck**

Run: `cd packages/miniapp && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/miniapp/src/ui/StatusFeed.tsx
git commit -m "feat(miniapp): StatusFeed virtualized list + empty state"
```

---

### Task 17: Rewrite `tabs/Status.tsx`

**Files:**
- Modify: `packages/miniapp/src/tabs/Status.tsx`

- [ ] **Step 1: Replace contents**

Replace the full contents of `packages/miniapp/src/tabs/Status.tsx` with:

```tsx
import { useEffect, useRef, useState } from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import type { WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useAppTheme } from "../lib/theme";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { StatusDashboard } from "../ui/StatusDashboard";
import { StatusFeed } from "../ui/StatusFeed";
import { useStatusSummary } from "../chat/hooks/useStatusSummary";
import { useStatusFeed } from "../chat/hooks/useStatusFeed";

export function Status({
  api,
  live,
}: {
  api: ApiClient;
  live: LiveClient;
}): JSX.Element {
  const theme = useAppTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const feedRef = useRef<VirtuosoHandle | null>(null);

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

  const { summary } = useStatusSummary(api, live, current);
  const { events, loading } = useStatusFeed(api, live, current);

  const scrollToFirstApproval = (): void => {
    const idx = events.findIndex((e) => e.kind === "approval");
    if (idx >= 0) feedRef.current?.scrollToIndex({ index: idx, align: "start" });
  };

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
      <StatusDashboard
        theme={theme}
        summary={summary}
        onApprovalsClick={scrollToFirstApproval}
      />
      <div
        style={{
          padding: "10px 12px 4px",
          fontSize: 11,
          color: theme.textMuted,
          letterSpacing: 0.3,
          textTransform: "uppercase",
        }}
      >
        Активность
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <StatusFeed
          ref={feedRef}
          theme={theme}
          events={events}
          loading={loading}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `cd packages/miniapp && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Run miniapp test suite**

Run: `cd packages/miniapp && bun run test`
Expected: all tests PASS, nothing broken by the rewrite.

- [ ] **Step 4: Commit**

```bash
git add packages/miniapp/src/tabs/Status.tsx
git commit -m "feat(miniapp): rewrite Status tab as dashboard + feed page"
```

---

### Task 18: Full test sweep and manual smoke

**Files:** none

- [ ] **Step 1: Run full daemon test suite**

Run from repo root: `bun test`
Expected: all tests pass.

- [ ] **Step 2: Typecheck whole repo**

Run: `bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Build miniapp**

Run: `cd packages/miniapp && bun run build`
Expected: build succeeds; no errors.

- [ ] **Step 4: Restart daemon and smoke in Telegram**

Kill any running daemon (`pkill -f 'packages/daemon/src/index.ts'` or stop the existing `bun run` process), then start it fresh: `bun run daemon`.

Open the MiniApp in Telegram. Expected observations:
- Status tab shows 5 dashboard cards within ~1s.
- Feed shows at least one `system` row «MCP connected» and «Tunnel ready».
- Send a Telegram message that triggers a Claude `reply` → feed gains two rows (`tool:start` then `tool:done`).
- Trigger an approval (e.g. run a non-allowlisted tool) → feed gains `approval:start`; approve → `approval:done` appears.

If any step fails, diagnose before moving on.

- [ ] **Step 5: Merge/PR**

Push the branch and open a PR when ready. The spec and plan live at:
- `docs/superpowers/specs/2026-04-19-miniapp-status-page-design.md`
- `docs/superpowers/plans/2026-04-19-miniapp-status-page.md`

---

## Self-Review

Fresh-eye check against the spec:

1. **Spec coverage:**
   - §4.1 layout (selector → strip → divider → feed) → Task 17.
   - §4.2 five dashboard cards → Tasks 13, 14.
   - §4.3 feed row + icons + expand → Task 15.
   - §4.4 empty state with Обновить button → Task 16.
   - §4.5 live updates (prepend, cap, summary refresh) → Tasks 11, 12.
   - §5.1 auto-emission (tools, approvals, MCP connect/disconnect, tunnel) → Tasks 4, 5, 6, 7.
   - §5.2 summary endpoint → Task 8.
   - §5.3 WS protocol unchanged → respected (no new messages).
   - §6 file list matches; `StatusTree.tsx` left untouched on disk by design.
   - §7 tests — daemon unit + integration tests + miniapp component/hook tests → Tasks 2, 3, 4, 5, 6, 8, 12, 13, 14, 15. Manual smoke in Task 18.
   - §8 decisions respected (tag-based `kind`, default workspace only for tunnel, in-memory `tunnelStartedAt`, 15s poll).

2. **Placeholder scan:** No TBD/TODO. Each step either shows code or names the exact file and edit. Test code is fully written, not «add tests for the above».

3. **Type consistency:**
   - `StatusEventKind` used identically in shared, helper, repo, hooks, components.
   - `StatusSummary` fields identical across protocol, route, hook, dashboard.
   - `emitAutoStatus(repo, hub, workspaceId, input)` signature matches all call sites (Tasks 4, 5, 6, 7).
   - `useStatusFeed` return shape `{ events, loading, error }` matches consumer in Task 17 (uses `events`, `loading`).
   - `useStatusSummary` return shape `{ summary, error, refresh }` — consumer only uses `summary`; unused `refresh`/`error` are fine to expose for future UI.

4. **Ambiguity:** `recordStatusAsToolEvent` keeps looking for `tool:<name>` tags — auto-emitted events don't carry those, so the call becomes a no-op for them. That's intentional (we don't want to double-write to `tool_events`). Noted.

No gaps; plan ready for execution.
