# MiniApp Tasks Page — Design

**Date:** 2026-04-19
**Status:** Draft — awaiting user review
**Scope:** Replace the current Tasks-tab placeholder with a read-only mirror of Claude's `TodoWrite` plan for the active workspace. Plan updates are auto-pushed from the Claude Code plugin via a `PostToolUse` hook.

## 1. Problem

`tabs/Tasks.tsx` is a placeholder that says «Tasks — скоро … синхронизация TodoWrite из активной Claude-сессии». The original MVP spec lists “MiniApp Tasks tab с двусторонней синхронизацией TodoWrite” as a post-v1 item. We now ship the read-only leg: see Claude's current plan from the phone, updated the moment Claude edits it.

## 2. Goals

- Surface the latest `TodoWrite` snapshot for the current workspace in the miniapp, with live updates.
- Zero manual steps for Claude — the plugin hook pushes the plan automatically on each `TodoWrite` call.
- Single HTTP round-trip per update, single table, no schema bloat.

## 3. Non-goals

- No two-way editing (user cannot change Claude's plan from the miniapp).
- No per-session plans (we store one current snapshot per workspace; a new session overwrites).
- No history / archive / timeline.
- No filters, search, tags, priorities, due dates.
- No standalone task creation — this is a mirror only.
- No changes to Status or Chat tabs (beyond one Status auto-event noted in §5.5).

## 4. User-facing design

### 4.1 Layout (`tabs/Tasks.tsx`)

Top to bottom:
1. `WorkspaceSelector` — same component used on Status/Chat, sticky top.
2. Header strip: title «План», right-aligned muted «обновлено N m/h ago» (relative to `updated_at`). If no snapshot exists, no time is shown.
3. Task list body: flat vertical list of `TaskRow` items.
4. Empty state (if snapshot is missing or `tasks.length === 0`): centred muted text «Claude не ведёт план в этой сессии.» plus a small «Обновить» button that re-issues the fetch.

### 4.2 `TaskRow`

One row ~48px tall, rounded 10px, light border, match existing theme tokens (`theme.bg`, `theme.border`, `theme.text`, `theme.textMuted`, `theme.accent`, `theme.danger`).

Anatomy:
- Leading glyph (24px square), semantic by status:
  - `pending` → empty circle `○`, muted.
  - `in_progress` → filled circle `●`, accent colour.
  - `completed` → checkmark `✓`, muted.
- Subject line: single line, ellipsised on overflow. Colour:
  - `pending` → `theme.text`
  - `in_progress` → `theme.text` with `fontWeight: 600`
  - `completed` → `theme.textMuted`, `textDecoration: "line-through"`
- No trailing widget. No tap action on v1 (could be used for scroll-into-view later).

### 4.3 Live updates

Backend broadcasts `tasks_update` on each snapshot write. `useTasks(api, live, wsId)` consumes it and fully replaces its state — we are storing only the latest snapshot, there is nothing to merge.

## 5. Backend design

### 5.1 Database

New migration `packages/daemon/src/db/migrations/003_tasks.sql`:

```sql
CREATE TABLE tasks_snapshot (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tasks_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
```

Primary-keyed by `workspace_id` — only one snapshot per workspace. Writes are UPSERT (`INSERT … ON CONFLICT(workspace_id) DO UPDATE`).

### 5.2 Repository

`packages/daemon/src/db/tasks.ts`:

```ts
export interface TaskRow {
  id: string;
  subject: string;
  status: "pending" | "in_progress" | "completed";
}

export interface TaskSnapshotRecord {
  workspace_id: string;
  tasks: TaskRow[];
  updated_at: number;
}

export class TasksRepo {
  constructor(private db: Database) {}
  upsert(workspaceId: string, tasks: TaskRow[]): TaskSnapshotRecord;
  getLatest(workspaceId: string): TaskSnapshotRecord | null;
}
```

### 5.3 Protocol types (shared)

Added to `packages/shared/src/protocol.ts`:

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

And extend `DaemonToMiniMsg`:

```ts
export type DaemonToMiniMsg =
  | { type: "status_event"; workspace_id: string; event: StatusEventRecord }
  | { type: "workspace_update"; workspace: WorkspaceSummary }
  | { type: "tunnel_url_changed"; url: string }
  | { type: "tasks_update"; workspace_id: string; snapshot: TaskSnapshot }
  | ChatWsEvent;
```

### 5.4 HTTP endpoints

New router `packages/daemon/src/http/routes-tasks.ts`:

- `GET /api/workspaces/:id/tasks` — JWT auth (same `jwtAuth` middleware as the rest of `/api`). Returns `TaskSnapshot | { snapshot: null }`. 200 on both.
- `POST /api/hook/tasks` — hook-token auth (new middleware `hookTokenAuth(secret)` that compares `x-mcp-tg-hook-token` header to `env.hookToken`, and rejects requests whose remote address is not loopback; uses Hono's `c.req.raw` socket info or falls back to trusting the `X-Forwarded-For` being absent). Body: `{ workspace_slug: string; tasks: Task[]; ts?: number }`. If `workspace_slug` is unknown (no row in `workspaces`), respond 404. On success, upsert and broadcast `tasks_update` via `WsHub.broadcastTasks(workspaceId, snapshot)`.

Env: `MCP_TG_HOOK_TOKEN`. If unset at daemon boot, the `POST /api/hook/tasks` route is not mounted (and `routes-tasks.ts` logs a warning once). This keeps prod deployments safe by default — the user opts in by setting the token in `.env`.

### 5.5 WsHub

Add `broadcastTasks(workspaceId, snapshot)` — same shape as `broadcastStatus`. No changes to the subscriber protocol beyond §5.3.

### 5.6 Status integration

After each snapshot write, emit one `status_event` via the existing `emitAutoStatus` helper:

```ts
emitAutoStatus(statusRepo, hub, workspaceId, {
  kind: "system",
  phase: "done",
  title: "Tasks synced",
  detail: `${tasks.length} задач`,
});
```

That surfaces the update on the Status feed so activity history stays complete.

### 5.7 Workspace-slug derivation

The hook needs to send the same workspace slug that the mcp-server computes from CWD. Today that logic lives in `packages/mcp-server/src/index.ts` (a `slugify(cwd)` function with a short hash). We extract it into `packages/shared/src/workspace-slug.ts` (pure function, no external deps) and re-export from `@mcp-tg/shared`. Both the mcp-server and the hook import it.

## 6. Plugin hook

### 6.1 Script

`plugin/scripts/post-tool-use-tasks-hook.mjs`:

- Reads the hook payload from stdin (Claude Code hooks receive JSON on stdin).
- No-ops if `tool_name !== "TodoWrite"`.
- Extracts the tasks from the payload's `tool_input.todos` array. Claude Code's `TodoWrite` payload schema today: `{ todos: [{ id, content, status }] }`. Maps to our `Task` shape: `id → id`, `content → subject`, `status → status`.
- Computes `workspace_slug` from `cwd` using the shared helper.
- Reads `MCP_TG_DAEMON_PORT` (default 17080) and `MCP_TG_HOOK_TOKEN` from env. If token is unset, exit 0 silently (hook not enabled).
- POSTs to `http://127.0.0.1:<port>/api/hook/tasks` with body `{ workspace_slug, tasks, ts: Date.now() }` and `x-mcp-tg-hook-token` header.
- On any error: log to stderr (Claude Code surfaces hook stderr in the TUI), do not fail the original tool call.

### 6.2 Registration

Extend `plugin/hooks/hooks.json`:

```json
{
  "PostToolUse": [
    {
      "matcher": "TodoWrite",
      "hooks": [
        { "type": "command", "command": "node ${CLAUDE_PLUGIN_ROOT}/scripts/post-tool-use-tasks-hook.mjs" }
      ]
    }
  ]
}
```

If the file already contains a `PostToolUse` array, append to it instead of replacing.

### 6.3 Token rollout

Document in plugin README / configure skill that users set `MCP_TG_HOOK_TOKEN=<random 32 chars>` in `~/.mcp-tg/.env`. The configure flow generates one on first run if absent.

## 7. Frontend components

### 7.1 New files

```
packages/miniapp/src/tabs/Tasks.tsx            # rewrite
packages/miniapp/src/ui/TaskRow.tsx            # NEW
packages/miniapp/src/ui/TaskList.tsx           # NEW
packages/miniapp/src/chat/hooks/useTasks.ts    # NEW
packages/miniapp/src/chat/hooks/useTasks.test.ts  # NEW
packages/miniapp/src/ui/TaskRow.test.tsx       # NEW
packages/miniapp/src/ui/TaskList.test.tsx      # NEW
```

### 7.2 Hook contract

```ts
export function useTasks(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { snapshot: TaskSnapshot | null; loading: boolean; error: string | null; refresh: () => void };
```

Initial fetch + subscribe to `tasks_update`. Full replacement on each WS message for the current workspace (no merging).

### 7.3 `api.getTasks(wsId)`

New prototype extension on `ApiClient`, pattern identical to `statusSummary`. Returns `Promise<TaskSnapshot | null>` (server returns `{ snapshot: null }` when absent, client unwraps to `null`).

## 8. Testing

### Daemon

- `tasks-repo.test.ts` — upsert idempotency, getLatest returns the most recent write, empty-list snapshots round-trip.
- `migrations.test.ts` (existing) — assert `tasks_snapshot` table exists and FK works.
- `http-tasks.test.ts` — `GET` returns `null` when no snapshot; returns snapshot after write; 401 without JWT; `POST /api/hook/tasks` with correct token writes + broadcasts; wrong token → 401; unknown workspace → 404; non-loopback → 403.
- `ws-hub.test.ts` (existing) — add `broadcastTasks` subscriber test.
- Re-verify `e2e-smoke.test.ts` stays green.

### Plugin hook

- `plugin/scripts/post-tool-use-tasks-hook.test.mjs` — invoke the script with a fake stdin payload and a running mock HTTP server; assert the right URL, headers, and JSON body. Use `node --test` or a thin bespoke harness — the rest of the plugin has no Node tests yet, so we keep it minimal (one file, vanilla Node).

### MiniApp

- `useTasks.test.ts` — initial fetch populates snapshot; WS replacement on match; ignores mismatched workspace.
- `TaskRow.test.tsx` — renders all three status glyphs, applies `line-through` on completed, accent on in-progress.
- `TaskList.test.tsx` — renders N rows in order; empty state text + Обновить button wiring.

### Manual

- Start daemon with `MCP_TG_HOOK_TOKEN` set in `.env`.
- In a Claude Code session, run `TodoWrite` with three items.
- Confirm miniapp Tasks tab updates within ~200ms.
- Flip one item to `in_progress`, then `completed`; confirm live updates.

## 9. Decisions / trade-offs

- **Plain `PRIMARY KEY workspace_id`** instead of a history table: we YAGNI'd the archive and it keeps the repo a two-method class.
- **Hook-token in `.env`** over signed JWT: the hook runs on the same host as the daemon and the endpoint is loopback-gated. Simpler than minting per-request tokens.
- **Do not pass through status_id / ancillary TodoWrite fields** (priority, activeForm, description): v1 shows subject + status only. Re-enable more fields if the visual design asks for them.
- **Workspace discovery**: reuse the same CWD-based slug that mcp-server uses. If the daemon hasn't seen the workspace yet (mcp-server hasn't connected), the hook POST returns 404 and is a no-op — user opens the project in Claude Code once, daemon records the workspace, subsequent hook pushes succeed.
- **No per-session plans**: Claude Code sessions bleed into one another anyway within the same workspace; the latest plan wins. Simpler mental model.
- **No two-way**: adding user-originated tasks would require distinguishing "user task" from "Claude task" and dealing with drift. Park for v2.

## 10. Affected files (summary)

```
packages/shared/src/protocol.ts                  # + Task, TaskSnapshot, TaskStatus, tasks_update WS msg
packages/shared/src/workspace-slug.ts            # NEW (extracted from mcp-server)
packages/shared/src/index.ts                     # re-export workspace-slug helper

packages/mcp-server/src/index.ts                 # import slug helper from shared

packages/daemon/src/db/migrations/003_tasks.sql  # NEW
packages/daemon/src/db/tasks.ts                  # NEW (TasksRepo)
packages/daemon/src/ws/hub.ts                    # + broadcastTasks
packages/daemon/src/http/server.ts               # mount routes-tasks
packages/daemon/src/http/routes-tasks.ts         # NEW
packages/daemon/src/http/middleware.ts           # + hookTokenAuth
packages/daemon/src/config/env.ts                # + hookToken (MCP_TG_HOOK_TOKEN)

packages/daemon/tests/tasks-repo.test.ts         # NEW
packages/daemon/tests/http-tasks.test.ts         # NEW
packages/daemon/tests/ws-hub.test.ts             # + broadcastTasks case
packages/daemon/tests/migrations.test.ts         # + tasks_snapshot assertion

plugin/scripts/post-tool-use-tasks-hook.mjs      # NEW
plugin/scripts/post-tool-use-tasks-hook.test.mjs # NEW
plugin/hooks/hooks.json                          # + PostToolUse/TodoWrite entry

packages/miniapp/src/tabs/Tasks.tsx              # rewrite
packages/miniapp/src/ui/TaskRow.tsx              # NEW
packages/miniapp/src/ui/TaskList.tsx             # NEW
packages/miniapp/src/chat/hooks/useTasks.ts      # NEW
packages/miniapp/src/lib/api.ts                  # + getTasks
packages/miniapp/src/ui/TaskRow.test.tsx         # NEW
packages/miniapp/src/ui/TaskList.test.tsx        # NEW
packages/miniapp/src/chat/hooks/useTasks.test.ts # NEW
```

## 11. Rollout

- New migration — one-way only (adds a table, no destructive changes). Existing deployments pick it up on next daemon start.
- Hook requires `MCP_TG_HOOK_TOKEN` — if users have no token set, the feature is inert (hook no-ops, route unmounted). No breakage.
- No feature flag in the miniapp: empty snapshot renders empty state, which is correct pre-hook-install.
