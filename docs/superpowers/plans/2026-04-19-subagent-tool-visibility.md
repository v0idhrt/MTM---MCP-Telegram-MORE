# Sub-agent & Tool Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture Claude Code's tool activity (main + sub-agents) into the daemon and render it live in the miniapp.

**Architecture:** Claude Code hooks (`PreToolUse` / `PostToolUse` / `SubagentStop`) POST to a daemon endpoint that persists into `tool_events` and `agent_sessions`, broadcasts via WS. Miniapp renders a sticky status bar and collapsible per-agent bubbles. "Important" tools (write-actions + MCP + Task) also emit `status_events(kind:tool)` so the existing live feed picks them up without a second subscription.

**Tech Stack:** Bun, SQLite (bun:sqlite), Hono (HTTP), native WS, React 18 (miniapp), Bun test + @testing-library.

**Reference:** `docs/superpowers/specs/2026-04-19-subagent-tool-visibility-design.md`

---

## File Structure

**New files:**
- `packages/shared/src/tool-events.ts` — shared types (`ToolEvent`, `AgentSession`, `AgentStateSnapshot`, `HookEventPayload`).
- `packages/shared/src/tool-importance.ts` — `isImportantTool(name)` classifier.
- `packages/shared/src/tool-summary.ts` — `summarizeToolInput(toolName, input)` per-tool summarizer.
- `packages/shared/tests/tool-importance.test.ts`
- `packages/shared/tests/tool-summary.test.ts`
- `packages/daemon/src/db/migrations/005_tool_events_v2.sql` — schema changes.
- `packages/daemon/src/db/agent-sessions.ts` — `AgentSessionsRepo`.
- `packages/daemon/src/db/tool-events-cleanup.ts` — TTL cleanup job.
- `packages/daemon/src/http/routes-tool-events.ts` — HTTP routes (hook + query).
- `packages/daemon/tests/agent-sessions.test.ts`
- `packages/daemon/tests/tool-events-insert.test.ts`
- `packages/daemon/tests/tool-events-ttl.test.ts`
- `packages/daemon/tests/tool-events-hook.test.ts`
- `packages/daemon/tests/tool-events-query.test.ts`
- `packages/daemon/tests/ws-tool-events.test.ts`
- `packages/miniapp/src/chat/StickyStatusBar.tsx`
- `packages/miniapp/src/chat/StickyStatusBar.test.tsx`
- `packages/miniapp/src/chat/AgentBubble.tsx`
- `packages/miniapp/src/chat/AgentBubble.test.tsx`
- `packages/miniapp/src/chat/hooks/useAgentState.ts`
- `packages/miniapp/src/chat/hooks/useAgentState.test.ts`
- `packages/miniapp/src/chat/hooks/useAgentTools.ts`
- `packages/miniapp/src/chat/hooks/useAgentTools.test.ts`
- `plugin/hooks/tool-events.sh` — shell shim that reshapes Claude hook stdin into our payload.
- `plugin/commands/mcp-telegram-configure-hooks.md` (or integrate into existing configure skill — see Task 14).

**Modified files:**
- `packages/daemon/src/db/tool-events.ts` — extend `ToolEventInput` / `ToolEventRow` with `agent_label`, `is_important`; add agent-filtered query.
- `packages/daemon/src/ws/hub.ts` — add `broadcastToolEvent`, `broadcastAgentState`, subscribe/unsubscribe per-agent.
- `packages/daemon/src/ws/routes.ts` — handle `subscribe_tools` / `unsubscribe_tools` messages.
- `packages/daemon/src/http/server.ts` — mount `routes-tool-events.ts`.
- `packages/daemon/src/index.ts` — start cleanup cron on boot.
- `packages/daemon/tests/migrations.test.ts` — bump schema assertion "4" → "5", assert `agent_sessions` exists.
- `packages/shared/src/index.ts` — re-export new types.
- `packages/shared/src/protocol.ts` — add `ToolEventMsg`, `AgentStateMsg`, inbound `SubscribeToolsMsg`, `UnsubscribeToolsMsg`.
- `packages/miniapp/src/chat/ToolChip.tsx` — render `agent_label` when present.
- `packages/miniapp/src/chat/Chat.tsx` — mount `StickyStatusBar`; thread `AgentBubble` into message feed.
- `packages/miniapp/src/lib/api.ts` — add `getAgentSessions`, `getToolEvents` methods.
- `packages/miniapp/src/lib/ws.ts` — add `subscribeTools(agent)` / `unsubscribeTools(agent)` methods.

**Rationale for split:**
- DB repos stay per-entity (tool-events, agent-sessions, tool-events-cleanup) — changes together stay together but each file has one responsibility.
- HTTP routes grouped into `routes-tool-events.ts` (hook ingress + miniapp query) because they share validation helpers; splitting further would fragment tests.
- Miniapp separates presentation (`*.tsx`) from data flow (`hooks/`) — mirrors existing `useTasks` / `TaskList` split.

---

## Task 1: Migration 005 + schema test

**Files:**
- Create: `packages/daemon/src/db/migrations/005_tool_events_v2.sql`
- Modify: `packages/daemon/tests/migrations.test.ts`

- [ ] **Step 1: Update failing schema test**

Replace the schema-version assertion and add agent_sessions check.

```typescript
// packages/daemon/tests/migrations.test.ts — replace the first test:
test("runMigrations applies all migrations and bumps schema_version to 5", () => {
  const db = new Database(":memory:");
  runMigrations(db);

  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("5");

  const tables = db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  expect(tables).toContain("workspaces");
  expect(tables).toContain("messages");
  expect(tables).toContain("status_events");
  expect(tables).toContain("allowlist");
  expect(tables).toContain("config");
  expect(tables).toContain("tool_allowlist");
  expect(tables).toContain("approvals");
  expect(tables).toContain("tasks_snapshot");
  expect(tables).toContain("agent_sessions");

  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(tool_events)")
    .all()
    .map((r) => r.name);
  expect(cols).toContain("agent_label");
  expect(cols).toContain("is_important");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/migrations.test.ts`
Expected: FAIL — `expect(version?.value).toBe("5")` got `"4"`, or `toContain("agent_sessions")` fails.

- [ ] **Step 3: Write migration SQL**

```sql
-- packages/daemon/src/db/migrations/005_tool_events_v2.sql
ALTER TABLE tool_events ADD COLUMN agent_label TEXT;
ALTER TABLE tool_events ADD COLUMN is_important INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tool_events_ws_agent
  ON tool_events(workspace_id, agent, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  agent_label TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  stop_reason TEXT,
  total_tool_calls INTEGER NOT NULL DEFAULT 0,
  UNIQUE(workspace_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_sessions_active
  ON agent_sessions(workspace_id, finished_at);

UPDATE config SET value = '5' WHERE key = 'schema_version';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/daemon && bun test tests/migrations.test.ts`
Expected: PASS.

- [ ] **Step 5: Run full daemon suite**

Run: `cd packages/daemon && bun test`
Expected: all green (tool_events repo still works because new columns are nullable or have defaults).

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/db/migrations/005_tool_events_v2.sql packages/daemon/tests/migrations.test.ts
git commit -m "feat(daemon): migration 005 adds agent_sessions + tool_events v2 columns"
```

---

## Task 2: Shared types for tool events

**Files:**
- Create: `packages/shared/src/tool-events.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Write types**

```typescript
// packages/shared/src/tool-events.ts
export type ToolPhase = "start" | "progress" | "done" | "error";
export type HookEventKind = "PreToolUse" | "PostToolUse" | "SubagentStop";

export interface ToolEvent {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;                    // shortened session_id (8 chars)
  parent_agent: string | null;
  agent_label: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: ToolPhase;
  duration_ms: number | null;
  detail: string | null;
  is_important: boolean;
  created_at: number;
}

export interface AgentSession {
  id: number;
  workspace_id: string;
  session_id: string;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  started_at: number;
  finished_at: number | null;
  stop_reason: "success" | "error" | "interrupted" | null;
  total_tool_calls: number;
}

export interface ActiveAgentEntry {
  agent: string;
  agent_label: string | null;
  parent_agent: string | null;
  started_at: number;
  current_tool: {
    tool_name: string;
    args_summary: string | null;
    started_at: number;
  } | null;
}

export interface AgentStateSnapshot {
  workspace_id: string;
  active_sessions: ActiveAgentEntry[];
}

export interface HookEventPayload {
  event: HookEventKind;
  workspace_slug: string;
  session_id: string;
  parent_session_id?: string | null;
  agent_label?: string | null;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: unknown;
  tool_response?: { error?: string; output?: unknown } | null;
  duration_ms?: number;
  timestamp?: number;
  stop_reason?: "success" | "error" | "interrupted";
  total_tool_calls?: number;
}
```

- [ ] **Step 2: Re-export from index**

```typescript
// packages/shared/src/index.ts — add at bottom:
export * from "./tool-events";
```

- [ ] **Step 3: Verify typecheck**

Run: `cd packages/shared && bun run typecheck` (if exists) or `bunx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/tool-events.ts packages/shared/src/index.ts
git commit -m "feat(shared): tool-events + agent-sessions types"
```

---

## Task 3: isImportantTool classifier

**Files:**
- Create: `packages/shared/src/tool-importance.ts`
- Create: `packages/shared/tests/tool-importance.test.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/shared/tests/tool-importance.test.ts
import { expect, test } from "bun:test";
import { isImportantTool } from "../src/tool-importance";

test("write-action tools are important", () => {
  expect(isImportantTool("Bash")).toBe(true);
  expect(isImportantTool("Edit")).toBe(true);
  expect(isImportantTool("Write")).toBe(true);
  expect(isImportantTool("MultiEdit")).toBe(true);
  expect(isImportantTool("NotebookEdit")).toBe(true);
  expect(isImportantTool("Task")).toBe(true);
});

test("read-only tools are not important", () => {
  expect(isImportantTool("Read")).toBe(false);
  expect(isImportantTool("Grep")).toBe(false);
  expect(isImportantTool("Glob")).toBe(false);
  expect(isImportantTool("LS")).toBe(false);
});

test("mcp__* prefix is always important", () => {
  expect(isImportantTool("mcp__telegram__reply")).toBe(true);
  expect(isImportantTool("mcp__anything")).toBe(true);
});

test("unknown tool defaults to not important", () => {
  expect(isImportantTool("SomeCustomTool")).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/shared && bun test tests/tool-importance.test.ts`
Expected: FAIL — "Cannot find module '../src/tool-importance'".

- [ ] **Step 3: Write implementation**

```typescript
// packages/shared/src/tool-importance.ts
const IMPORTANT_TOOLS: ReadonlySet<string> = new Set([
  "Bash",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Task",
]);

export function isImportantTool(name: string): boolean {
  if (IMPORTANT_TOOLS.has(name)) return true;
  if (name.startsWith("mcp__")) return true;
  return false;
}
```

Add to `packages/shared/src/index.ts`:
```typescript
export * from "./tool-importance";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/shared && bun test tests/tool-importance.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/tool-importance.ts packages/shared/tests/tool-importance.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): isImportantTool classifier"
```

---

## Task 4: summarizeToolInput

**Files:**
- Create: `packages/shared/src/tool-summary.ts`
- Create: `packages/shared/tests/tool-summary.test.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/shared/tests/tool-summary.test.ts
import { expect, test } from "bun:test";
import { summarizeToolInput } from "../src/tool-summary";

test("Bash summarizes to first 120 chars of command", () => {
  expect(summarizeToolInput("Bash", { command: "pytest tests/" })).toBe("pytest tests/");
  const long = "a".repeat(200);
  const s = summarizeToolInput("Bash", { command: long });
  expect(s?.length).toBe(120);
});

test("Edit/Write/MultiEdit use basename of file_path", () => {
  expect(summarizeToolInput("Edit", { file_path: "/a/b/c.ts" })).toBe("c.ts");
  expect(summarizeToolInput("Write", { file_path: "x/y.md" })).toBe("y.md");
  expect(summarizeToolInput("MultiEdit", { file_path: "foo.py" })).toBe("foo.py");
});

test("Read uses basename", () => {
  expect(summarizeToolInput("Read", { file_path: "/home/user/file.ts" })).toBe("file.ts");
});

test("Task combines subagent_type and description", () => {
  const s = summarizeToolInput("Task", {
    subagent_type: "debugger",
    description: "find the bug",
  });
  expect(s).toBe("debugger: find the bug");
});

test("mcp__* includes tool_name and truncated JSON", () => {
  const s = summarizeToolInput("mcp__telegram__reply", { chat_id: "1", text: "hi" });
  expect(s).toContain("mcp__telegram__reply");
  expect(s?.length).toBeLessThanOrEqual(120);
});

test("unknown tool stringifies JSON truncated to 120", () => {
  const s = summarizeToolInput("Weird", { key: "value" });
  expect(s).toBe('{"key":"value"}');
});

test("null/undefined input returns null", () => {
  expect(summarizeToolInput("Edit", null)).toBeNull();
  expect(summarizeToolInput("Edit", undefined)).toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/shared && bun test tests/tool-summary.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write implementation**

```typescript
// packages/shared/src/tool-summary.ts
const MAX_LEN = 120;

function basename(p: string): string {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}

function trunc(s: string, n = MAX_LEN): string {
  return s.length > n ? s.slice(0, n) : s;
}

export function summarizeToolInput(toolName: string, input: unknown): string | null {
  if (input == null || typeof input !== "object") return null;
  const obj = input as Record<string, unknown>;

  if (toolName === "Bash" && typeof obj.command === "string") {
    return trunc(obj.command);
  }
  if (
    (toolName === "Edit" || toolName === "Write" || toolName === "MultiEdit" ||
     toolName === "NotebookEdit" || toolName === "Read") &&
    typeof obj.file_path === "string"
  ) {
    return basename(obj.file_path);
  }
  if (toolName === "Task") {
    const t = typeof obj.subagent_type === "string" ? obj.subagent_type : "agent";
    const d = typeof obj.description === "string" ? obj.description : "";
    return trunc(d ? `${t}: ${d}` : t);
  }
  if (toolName.startsWith("mcp__")) {
    let preview = "";
    try {
      preview = JSON.stringify(obj).slice(0, MAX_LEN - toolName.length - 1);
    } catch {
      preview = "";
    }
    return trunc(preview ? `${toolName} ${preview}` : toolName);
  }
  try {
    return trunc(JSON.stringify(obj));
  } catch {
    return null;
  }
}
```

Add to `packages/shared/src/index.ts`:
```typescript
export * from "./tool-summary";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/shared && bun test tests/tool-summary.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/tool-summary.ts packages/shared/tests/tool-summary.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): summarizeToolInput per-tool summarizer"
```

---

## Task 5: Extend ToolEventsRepo

**Files:**
- Modify: `packages/daemon/src/db/tool-events.ts`
- Create: `packages/daemon/tests/tool-events-insert.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/daemon/tests/tool-events-insert.test.ts
import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ToolEventsRepo } from "../src/db/tool-events";

function setup(): { db: Database; repo: ToolEventsRepo } {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  return { db, repo: new ToolEventsRepo(db) };
}

test("insert stores agent_label and is_important", () => {
  const { repo } = setup();
  const row = repo.insert({
    workspaceId: "ws-1",
    agent: "a1b2c3d4",
    toolName: "Bash",
    phase: "start",
    agentLabel: "debugger",
    isImportant: true,
  });
  expect(row.agent_label).toBe("debugger");
  expect(row.is_important).toBe(1);
  expect(row.tool_name).toBe("Bash");
});

test("listByAgent returns events filtered by agent", () => {
  const { repo } = setup();
  repo.insert({ workspaceId: "ws-1", agent: "aaa", toolName: "Read", phase: "start", isImportant: false });
  repo.insert({ workspaceId: "ws-1", agent: "bbb", toolName: "Edit", phase: "start", isImportant: true });
  repo.insert({ workspaceId: "ws-1", agent: "aaa", toolName: "Bash", phase: "start", isImportant: true });
  const page = repo.listByAgent("ws-1", "aaa", null, 10);
  expect(page.items.length).toBe(2);
  expect(page.items.every((r) => r.agent === "aaa")).toBe(true);
});

test("deleteOlderThan removes rows before cutoff", () => {
  const { db, repo } = setup();
  // Manually insert old row with controlled created_at
  db.run(
    `INSERT INTO tool_events (workspace_id, agent, tool_name, phase, is_important, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ["ws-1", "old", "Bash", "done", 1, 1000],
  );
  repo.insert({ workspaceId: "ws-1", agent: "new", toolName: "Bash", phase: "done", isImportant: true });
  const deleted = repo.deleteOlderThan(2000);
  expect(deleted).toBe(1);
  const remaining = repo.listByAgent("ws-1", "new", null, 10);
  expect(remaining.items.length).toBe(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/tool-events-insert.test.ts`
Expected: FAIL — `insert` doesn't accept `agentLabel` / `isImportant`, `listByAgent` / `deleteOlderThan` undefined.

- [ ] **Step 3: Extend `ToolEventsRepo`**

Replace `packages/daemon/src/db/tool-events.ts` entirely:

```typescript
import type { Database } from "bun:sqlite";
import { cursorPage, type Page } from "./cursor-page";

export interface ToolEventInput {
  workspaceId: string;
  correlationId?: string;
  agent: string;
  parentAgent?: string | null;
  agentLabel?: string | null;
  toolName: string;
  argsSummary?: string | null;
  phase: "start" | "progress" | "done" | "error";
  durationMs?: number;
  detail?: string | null;
  isImportant?: boolean;
}

export interface ToolEventRow {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: "start" | "progress" | "done" | "error";
  duration_ms: number | null;
  detail: string | null;
  is_important: number;            // 0 | 1 (sqlite)
  created_at: number;
}

export class ToolEventsRepo {
  constructor(private db: Database) {}

  insert(i: ToolEventInput): ToolEventRow {
    const r = this.db.run(
      `INSERT INTO tool_events
        (workspace_id, correlation_id, agent, parent_agent, agent_label,
         tool_name, args_summary, phase, duration_ms, detail, is_important, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId,
        i.correlationId ?? null,
        i.agent,
        i.parentAgent ?? null,
        i.agentLabel ?? null,
        i.toolName,
        i.argsSummary ?? null,
        i.phase,
        i.durationMs ?? null,
        i.detail ?? null,
        i.isImportant ? 1 : 0,
        Date.now(),
      ],
    );
    const row = this.db
      .query<ToolEventRow, [number]>("SELECT * FROM tool_events WHERE id = ?")
      .get(Number(r.lastInsertRowid));
    if (!row) throw new Error("tool_events insert failed");
    return row;
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<ToolEventRow> {
    return cursorPage<ToolEventRow>(this.db, "tool_events", workspaceId, cursor, limit);
  }

  listByAgent(
    workspaceId: string,
    agent: string,
    cursor: string | null,
    limit: number,
  ): Page<ToolEventRow> {
    // cursor is "<created_at>:<id>" or null
    const [curTs, curId] = cursor ? cursor.split(":").map(Number) : [null, null];
    const rows = this.db
      .query<ToolEventRow, [string, string, number, number, number]>(
        `SELECT * FROM tool_events
         WHERE workspace_id = ? AND agent = ?
           AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
         ORDER BY created_at DESC, id DESC
         LIMIT ?`.replace(/\? IS NULL/, curTs == null ? "1" : "0"),
      )
      .all(
        workspaceId,
        agent,
        curTs ?? 0,
        curTs ?? 0,
        curId ?? 0,
        limit + 1,
      ) as ToolEventRow[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items,
      next_cursor: hasMore && last ? `${last.created_at}:${last.id}` : null,
    };
  }

  deleteOlderThan(cutoffMs: number): number {
    const r = this.db.run(`DELETE FROM tool_events WHERE created_at < ?`, [cutoffMs]);
    return Number(r.changes ?? 0);
  }
}
```

> **Note on cursor query:** the `.replace()` trick is ugly. If you prefer, write two separate queries (first-page vs next-page) and branch in JS — that's cleaner and this plan welcomes that rewrite. Tests don't care which path you take.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/daemon && bun test tests/tool-events-insert.test.ts`
Expected: PASS.

- [ ] **Step 5: Run full daemon suite**

Run: `cd packages/daemon && bun test`
Expected: all green (old callers of `ToolEventsRepo.insert` still work — all new fields are optional).

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/db/tool-events.ts packages/daemon/tests/tool-events-insert.test.ts
git commit -m "feat(daemon): extend ToolEventsRepo with agent_label/is_important + listByAgent + TTL cleanup"
```

---

## Task 6: AgentSessionsRepo

**Files:**
- Create: `packages/daemon/src/db/agent-sessions.ts`
- Create: `packages/daemon/tests/agent-sessions.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/daemon/tests/agent-sessions.test.ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { AgentSessionsRepo } from "../src/db/agent-sessions";

function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  return { db, repo: new AgentSessionsRepo(db) };
}

test("upsert creates new row on first call", () => {
  const { repo } = setup();
  const row = repo.upsert({
    workspaceId: "ws-1",
    sessionId: "sess_abc",
    agent: "sess_abc".slice(-8),
    parentAgent: "main",
    agentLabel: "debugger",
  });
  expect(row.session_id).toBe("sess_abc");
  expect(row.finished_at).toBeNull();
  expect(row.total_tool_calls).toBe(0);
});

test("upsert is idempotent on repeat — keeps started_at, does not reset counters", () => {
  const { repo } = setup();
  const first = repo.upsert({
    workspaceId: "ws-1", sessionId: "sess_abc", agent: "abc",
  });
  repo.incrementToolCalls("ws-1", "sess_abc");
  const second = repo.upsert({
    workspaceId: "ws-1", sessionId: "sess_abc", agent: "abc",
  });
  expect(second.started_at).toBe(first.started_at);
  expect(second.total_tool_calls).toBe(1);
});

test("incrementToolCalls bumps counter", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "s", agent: "s" });
  repo.incrementToolCalls("ws-1", "s");
  repo.incrementToolCalls("ws-1", "s");
  const row = repo.getBySessionId("ws-1", "s");
  expect(row?.total_tool_calls).toBe(2);
});

test("finish sets finished_at and stop_reason", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "s", agent: "s" });
  repo.finish("ws-1", "s", "success", 5);
  const row = repo.getBySessionId("ws-1", "s");
  expect(row?.finished_at).toBeGreaterThan(0);
  expect(row?.stop_reason).toBe("success");
  expect(row?.total_tool_calls).toBe(5);
});

test("listActive returns only finished_at IS NULL", () => {
  const { repo } = setup();
  repo.upsert({ workspaceId: "ws-1", sessionId: "active", agent: "a" });
  repo.upsert({ workspaceId: "ws-1", sessionId: "done", agent: "d" });
  repo.finish("ws-1", "done", "success", 0);
  const active = repo.listActive("ws-1");
  expect(active.map((r) => r.session_id)).toEqual(["active"]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/agent-sessions.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write implementation**

```typescript
// packages/daemon/src/db/agent-sessions.ts
import type { Database } from "bun:sqlite";

export interface AgentSessionUpsert {
  workspaceId: string;
  sessionId: string;
  agent: string;
  parentAgent?: string | null;
  agentLabel?: string | null;
}

export interface AgentSessionRow {
  id: number;
  workspace_id: string;
  session_id: string;
  agent: string;
  parent_agent: string | null;
  agent_label: string | null;
  started_at: number;
  finished_at: number | null;
  stop_reason: "success" | "error" | "interrupted" | null;
  total_tool_calls: number;
}

export class AgentSessionsRepo {
  constructor(private db: Database) {}

  upsert(i: AgentSessionUpsert): AgentSessionRow {
    const now = Date.now();
    this.db.run(
      `INSERT INTO agent_sessions
         (workspace_id, session_id, agent, parent_agent, agent_label, started_at, total_tool_calls)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(workspace_id, session_id) DO UPDATE SET
         agent_label = COALESCE(excluded.agent_label, agent_label),
         parent_agent = COALESCE(excluded.parent_agent, parent_agent)`,
      [i.workspaceId, i.sessionId, i.agent, i.parentAgent ?? null, i.agentLabel ?? null, now],
    );
    const row = this.getBySessionId(i.workspaceId, i.sessionId);
    if (!row) throw new Error("agent_sessions upsert failed");
    return row;
  }

  incrementToolCalls(workspaceId: string, sessionId: string): void {
    this.db.run(
      `UPDATE agent_sessions SET total_tool_calls = total_tool_calls + 1
       WHERE workspace_id = ? AND session_id = ?`,
      [workspaceId, sessionId],
    );
  }

  finish(
    workspaceId: string,
    sessionId: string,
    stopReason: "success" | "error" | "interrupted",
    totalToolCalls: number,
  ): void {
    this.db.run(
      `UPDATE agent_sessions
         SET finished_at = ?, stop_reason = ?, total_tool_calls = ?
       WHERE workspace_id = ? AND session_id = ?`,
      [Date.now(), stopReason, totalToolCalls, workspaceId, sessionId],
    );
  }

  getBySessionId(workspaceId: string, sessionId: string): AgentSessionRow | null {
    return (
      this.db
        .query<AgentSessionRow, [string, string]>(
          `SELECT * FROM agent_sessions WHERE workspace_id = ? AND session_id = ?`,
        )
        .get(workspaceId, sessionId) ?? null
    );
  }

  listActive(workspaceId: string): AgentSessionRow[] {
    return this.db
      .query<AgentSessionRow, [string]>(
        `SELECT * FROM agent_sessions
         WHERE workspace_id = ? AND finished_at IS NULL
         ORDER BY started_at ASC`,
      )
      .all(workspaceId);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/daemon && bun test tests/agent-sessions.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/agent-sessions.ts packages/daemon/tests/agent-sessions.test.ts
git commit -m "feat(daemon): AgentSessionsRepo with upsert/increment/finish/listActive"
```

---

## Task 7: TTL cleanup job

**Files:**
- Create: `packages/daemon/src/db/tool-events-cleanup.ts`
- Create: `packages/daemon/tests/tool-events-ttl.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/daemon/tests/tool-events-ttl.test.ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ToolEventsRepo } from "../src/db/tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { runToolEventsCleanup } from "../src/db/tool-events-cleanup";

test("runToolEventsCleanup deletes events older than TTL, keeps agent_sessions", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const tools = new ToolEventsRepo(db);
  const sessions = new AgentSessionsRepo(db);

  sessions.upsert({ workspaceId: "ws", sessionId: "s", agent: "s" });
  // Ancient row
  db.run(
    `INSERT INTO tool_events (workspace_id, agent, tool_name, phase, is_important, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ["ws", "s", "Bash", "done", 1, 1000],
  );
  tools.insert({ workspaceId: "ws", agent: "s", toolName: "Edit", phase: "done", isImportant: true });

  const ttlDays = 7;
  const deleted = runToolEventsCleanup(db, ttlDays);
  expect(deleted).toBe(1);

  // agent_sessions intact
  expect(sessions.getBySessionId("ws", "s")).not.toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/tool-events-ttl.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write implementation**

```typescript
// packages/daemon/src/db/tool-events-cleanup.ts
import type { Database } from "bun:sqlite";
import { ToolEventsRepo } from "./tool-events";

const DAY_MS = 24 * 60 * 60 * 1000;

export function runToolEventsCleanup(db: Database, ttlDays: number): number {
  const cutoff = Date.now() - ttlDays * DAY_MS;
  return new ToolEventsRepo(db).deleteOlderThan(cutoff);
}

export function startToolEventsCleanupCron(
  db: Database,
  ttlDays: number,
  intervalMs = 60 * 60 * 1000,
): { stop: () => void } {
  const tick = () => {
    try {
      runToolEventsCleanup(db, ttlDays);
    } catch (err) {
      console.error("[tool-events-cleanup]", err);
    }
  };
  tick();
  const id = setInterval(tick, intervalMs);
  return { stop: () => clearInterval(id) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/daemon && bun test tests/tool-events-ttl.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/tool-events-cleanup.ts packages/daemon/tests/tool-events-ttl.test.ts
git commit -m "feat(daemon): tool_events TTL cleanup (default 7d, hourly cron)"
```

---

## Task 8: POST /api/hook/tool-events

**Files:**
- Create: `packages/daemon/src/http/routes-tool-events.ts`
- Create: `packages/daemon/tests/tool-events-hook.test.ts`
- Modify: `packages/daemon/src/http/server.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/daemon/tests/tool-events-hook.test.ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { WsHub } from "../src/ws/hub";
import { toolEventsRoutes } from "../src/http/routes-tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { ToolEventsRepo } from "../src/db/tool-events";
import { StatusEventsRepo } from "../src/db/status-events";

function setup(hookToken: string | null = "secret") {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "proj", projectPath: "/p", sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route(
    "/api",
    toolEventsRoutes({
      db, jwt, hub, hookToken,
      tools: new ToolEventsRepo(db),
      sessions: new AgentSessionsRepo(db),
      statusEvents: new StatusEventsRepo(db),
    }),
  );
  return { db, app, hub };
}

async function post(app: Hono, body: unknown, token = "secret") {
  return app.request("/api/hook/tool-events", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-mcp-tg-hook-token": token,
    },
    body: JSON.stringify(body),
  });
}

test("401 without hook token", async () => {
  const { app } = setup();
  const res = await post(app, { event: "PreToolUse" }, "wrong");
  expect(res.status).toBe(401);
});

test("404 for unknown workspace_slug", async () => {
  const { app } = setup();
  const res = await post(app, {
    event: "PreToolUse",
    workspace_slug: "nope",
    session_id: "s",
    tool_name: "Bash",
    tool_use_id: "t1",
    tool_input: { command: "ls" },
  });
  expect(res.status).toBe(404);
});

test("PreToolUse inserts tool_events(phase:start) and upserts agent_session", async () => {
  const { app, db } = setup();
  const res = await post(app, {
    event: "PreToolUse",
    workspace_slug: "ws-1",
    session_id: "sess_abcdef12",
    parent_session_id: "sess_root",
    agent_label: "debugger",
    tool_name: "Bash",
    tool_use_id: "t1",
    tool_input: { command: "pytest" },
  });
  expect(res.status).toBe(204);
  const events = db.query("SELECT * FROM tool_events").all() as any[];
  expect(events.length).toBe(1);
  expect(events[0].phase).toBe("start");
  expect(events[0].agent).toBe("abcdef12");
  expect(events[0].agent_label).toBe("debugger");
  const sessions = db.query("SELECT * FROM agent_sessions").all() as any[];
  expect(sessions.length).toBe(1);
});

test("PostToolUse with successful result writes phase:done + emits status_events(kind:tool) for important tool", async () => {
  const { app, db } = setup();
  // First PreToolUse
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Edit", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
  });
  const res = await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Edit", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
    tool_response: { output: "ok" }, duration_ms: 42,
  });
  expect(res.status).toBe(204);
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events.map((e) => e.phase)).toEqual(["start", "done"]);
  expect(events[1].duration_ms).toBe(42);
  const statusEvents = db.query("SELECT * FROM status_events").all() as any[];
  expect(statusEvents.length).toBeGreaterThanOrEqual(1);
  expect(statusEvents[0].tags_json).toContain("kind:tool");
});

test("PostToolUse with tool_response.error writes phase:error", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "false" },
  });
  await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "false" },
    tool_response: { error: "non-zero exit" },
  });
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events[1].phase).toBe("error");
  expect(events[1].detail).toContain("non-zero exit");
});

test("unimportant tool does NOT emit status_events", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
  });
  await post(app, {
    event: "PostToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: "x.ts" },
    tool_response: { output: "..." },
  });
  const statusEvents = db.query("SELECT * FROM status_events").all() as any[];
  expect(statusEvents.length).toBe(0);
  const toolEvents = db.query("SELECT * FROM tool_events").all() as any[];
  expect(toolEvents.length).toBe(2);
});

test("SubagentStop marks session finished", async () => {
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "ls" },
  });
  const res = await post(app, {
    event: "SubagentStop", workspace_slug: "ws-1", session_id: "s",
    stop_reason: "success", total_tool_calls: 12,
  });
  expect(res.status).toBe(204);
  const rows = db.query("SELECT finished_at, stop_reason, total_tool_calls FROM agent_sessions").all() as any[];
  expect(rows[0].finished_at).toBeGreaterThan(0);
  expect(rows[0].stop_reason).toBe("success");
  expect(rows[0].total_tool_calls).toBe(12);
});

test("parent_session_id matching workspace root resolves to 'main'", async () => {
  // In this slice there is no workspace-root-session registry, so the rule is:
  // if parent_session_id is absent/null, parent_agent is "main".
  // This test just checks absent parent → "main".
  const { app, db } = setup();
  await post(app, {
    event: "PreToolUse", workspace_slug: "ws-1", session_id: "s",
    tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "ls" },
  });
  const row = db.query("SELECT parent_agent FROM tool_events").get() as any;
  expect(row.parent_agent).toBe("main");
});

test("route disabled when hookToken is null", async () => {
  const { app } = setup(null);
  const res = await post(app, { event: "PreToolUse", workspace_slug: "ws-1" }, "anything");
  expect(res.status).toBe(404);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/tool-events-hook.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write route implementation**

```typescript
// packages/daemon/src/http/routes-tool-events.ts
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { WsHub } from "../ws/hub";
import type { ToolEventsRepo } from "../db/tool-events";
import type { AgentSessionsRepo } from "../db/agent-sessions";
import type { StatusEventsRepo } from "../db/status-events";
import { WorkspacesRepo } from "../db/workspaces";
import { jwtAuth, hookTokenAuth } from "./middleware";
import { emitAutoStatus } from "../status-emit";
import {
  isImportantTool,
  summarizeToolInput,
  type HookEventPayload,
} from "@mcp-tg/shared";

export interface ToolEventsRoutesDeps {
  db: Database;
  jwt: JwtService;
  hub: WsHub;
  hookToken: string | null;
  tools: ToolEventsRepo;
  sessions: AgentSessionsRepo;
  statusEvents: StatusEventsRepo;
}

function shortAgent(sessionId: string): string {
  return sessionId.length > 8 ? sessionId.slice(-8) : sessionId;
}

function parentAgent(payload: HookEventPayload): string {
  const p = payload.parent_session_id;
  if (!p) return "main";
  return shortAgent(p);
}

export function toolEventsRoutes(deps: ToolEventsRoutesDeps): Hono {
  const app = new Hono();
  const workspaces = new WorkspacesRepo(deps.db);

  if (deps.hookToken) {
    app.post("/hook/tool-events", hookTokenAuth(deps.hookToken), async (c) => {
      let body: HookEventPayload;
      try {
        body = (await c.req.json()) as HookEventPayload;
      } catch {
        return c.json({ error: "bad request" }, 400);
      }
      if (!body.event || !body.workspace_slug || !body.session_id) {
        return c.json({ error: "bad request" }, 400);
      }
      const ws = workspaces.getById(body.workspace_slug);
      if (!ws) return c.json({ error: "not found" }, 404);

      const agent = shortAgent(body.session_id);
      const parent = parentAgent(body);

      if (body.event === "SubagentStop") {
        deps.sessions.finish(
          ws.id,
          body.session_id,
          body.stop_reason ?? "success",
          body.total_tool_calls ?? 0,
        );
        deps.hub.broadcastAgentState(ws.id, {
          workspace_id: ws.id,
          active_sessions: deps.sessions.listActive(ws.id).map((s) => ({
            agent: s.agent,
            agent_label: s.agent_label,
            parent_agent: s.parent_agent,
            started_at: s.started_at,
            current_tool: null,
          })),
        });
        return c.body(null, 204);
      }

      if (!body.tool_name) {
        return c.json({ error: "bad request: tool_name required" }, 400);
      }

      deps.sessions.upsert({
        workspaceId: ws.id,
        sessionId: body.session_id,
        agent,
        parentAgent: parent,
        agentLabel: body.agent_label ?? null,
      });

      const correlationId = body.tool_use_id ? `${body.session_id}:${body.tool_use_id}` : null;
      const important = isImportantTool(body.tool_name);
      const errored =
        body.event === "PostToolUse" &&
        body.tool_response != null &&
        typeof body.tool_response === "object" &&
        typeof (body.tool_response as { error?: unknown }).error === "string";
      const phase: "start" | "done" | "error" =
        body.event === "PreToolUse" ? "start" : errored ? "error" : "done";

      const row = deps.tools.insert({
        workspaceId: ws.id,
        correlationId: correlationId ?? undefined,
        agent,
        parentAgent: parent,
        agentLabel: body.agent_label ?? null,
        toolName: body.tool_name,
        argsSummary: summarizeToolInput(body.tool_name, body.tool_input) ?? undefined,
        phase,
        durationMs: body.duration_ms ?? undefined,
        detail: errored
          ? String((body.tool_response as { error: string }).error).slice(0, 200)
          : undefined,
        isImportant: important,
      });

      if (body.event === "PostToolUse") {
        deps.sessions.incrementToolCalls(ws.id, body.session_id);
      }

      if (important) {
        emitAutoStatus(deps.statusEvents, deps.hub, ws.id, {
          kind: "tool",
          phase,
          title: body.tool_name,
          detail: row.args_summary ?? undefined,
          correlation_id: correlationId ?? undefined,
          agent,
          parent_agent: parent,
        });
      }

      deps.hub.broadcastToolEvent(ws.id, {
        id: row.id,
        workspace_id: row.workspace_id,
        correlation_id: row.correlation_id,
        agent: row.agent,
        parent_agent: row.parent_agent,
        agent_label: row.agent_label,
        tool_name: row.tool_name,
        args_summary: row.args_summary,
        phase: row.phase,
        duration_ms: row.duration_ms,
        detail: row.detail,
        is_important: row.is_important === 1,
        created_at: row.created_at,
      });

      deps.hub.broadcastAgentState(ws.id, {
        workspace_id: ws.id,
        active_sessions: deps.sessions.listActive(ws.id).map((s) => {
          const current =
            phase === "start" && s.session_id === body.session_id
              ? {
                  tool_name: row.tool_name,
                  args_summary: row.args_summary,
                  started_at: row.created_at,
                }
              : null;
          return {
            agent: s.agent,
            agent_label: s.agent_label,
            parent_agent: s.parent_agent,
            started_at: s.started_at,
            current_tool: current,
          };
        }),
      });

      return c.body(null, 204);
    });
  } else {
    app.post("/hook/tool-events", (c) => c.json({ error: "not found" }, 404));
  }

  return app;
}
```

> **Note:** `broadcastToolEvent` and `broadcastAgentState` don't exist yet on WsHub — Task 9 adds them. Make this task compile by adding the methods as no-op stubs in `hub.ts` first (they'll be filled in Task 9), OR reorder: do Task 9 before Task 8. If you go in the listed order, the no-op stub looks like:
>
> ```typescript
> // In hub.ts (temporary stub for Task 8):
> broadcastToolEvent(_w: string, _e: unknown): void {}
> broadcastAgentState(_w: string, _s: unknown): void {}
> ```
>
> Task 9 replaces them with real implementations.

- [ ] **Step 4: Add hub stubs so route compiles**

Edit `packages/daemon/src/ws/hub.ts` — add at the end of the `WsHub` class (before final `}`):

```typescript
  // Stubs — real implementation in Task 9
  broadcastToolEvent(_workspaceId: string, _event: unknown): void {}
  broadcastAgentState(_workspaceId: string, _snapshot: unknown): void {}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd packages/daemon && bun test tests/tool-events-hook.test.ts`
Expected: PASS.

- [ ] **Step 6: Mount route in server.ts**

In `packages/daemon/src/http/server.ts`:

1. Add import:
```typescript
import { toolEventsRoutes } from "./routes-tool-events";
import { AgentSessionsRepo } from "../db/agent-sessions";
```

2. After the `tasksRoutes` registration block, add:
```typescript
  app.route(
    "/api",
    toolEventsRoutes({
      db: deps.db,
      jwt: deps.jwt,
      hub: deps.hub,
      hookToken: deps.hookToken,
      tools: new ToolEventsRepo(deps.db),
      sessions: new AgentSessionsRepo(deps.db),
      statusEvents: new StatusEventsRepo(deps.db),
    }),
  );
```

- [ ] **Step 7: Run full daemon suite**

Run: `cd packages/daemon && bun test`
Expected: all green.

- [ ] **Step 8: Commit**

```bash
git add packages/daemon/src/http/routes-tool-events.ts packages/daemon/src/http/server.ts packages/daemon/src/ws/hub.ts packages/daemon/tests/tool-events-hook.test.ts
git commit -m "feat(daemon): POST /api/hook/tool-events ingests PreToolUse/PostToolUse/SubagentStop"
```

---

## Task 9: WsHub — real broadcastToolEvent, broadcastAgentState + per-agent subs

**Files:**
- Modify: `packages/daemon/src/ws/hub.ts`
- Modify: `packages/daemon/src/ws/routes.ts`
- Modify: `packages/shared/src/protocol.ts`
- Create: `packages/daemon/tests/ws-tool-events.test.ts`

- [ ] **Step 1: Extend protocol types**

In `packages/shared/src/protocol.ts`, add inbound and outbound messages. Locate the existing union types `DaemonToMiniMsg` and `InboundMessage` (or similarly named) and add:

```typescript
// Add to outbound union (DaemonToMiniMsg):
  | {
      type: "tool_event";
      workspace_id: string;
      event: import("./tool-events").ToolEvent;
    }
  | {
      type: "agent_state";
      snapshot: import("./tool-events").AgentStateSnapshot;
    }

// Add inbound miniapp→daemon messages (create or extend union):
export type MiniToDaemonMsg =
  | { type: "subscribe_tools"; agent: string }
  | { type: "unsubscribe_tools"; agent: string };
```

If a union for inbound miniapp messages doesn't exist, export `MiniToDaemonMsg` as above — it's fine to start one.

- [ ] **Step 2: Write failing WS test**

```typescript
// packages/daemon/tests/ws-tool-events.test.ts
import { expect, test } from "bun:test";
import { WsHub } from "../src/ws/hub";
import type { DaemonToMiniMsg, ToolEvent, AgentStateSnapshot } from "@mcp-tg/shared";

function makeEvent(overrides: Partial<ToolEvent> = {}): ToolEvent {
  return {
    id: 1, workspace_id: "ws", correlation_id: null,
    agent: "aaa", parent_agent: "main", agent_label: null,
    tool_name: "Bash", args_summary: "ls", phase: "start",
    duration_ms: null, detail: null, is_important: true, created_at: 0,
    ...overrides,
  };
}

test("broadcastToolEvent only reaches subscribers of that agent", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  const sub = hub.addMiniappSubscriber("ws", (m) => received.push(m));
  hub.subscribeTools("ws", "aaa", (m) => received.push(m));

  hub.broadcastToolEvent("ws", makeEvent({ agent: "aaa" }));
  hub.broadcastToolEvent("ws", makeEvent({ id: 2, agent: "bbb" }));

  const toolMsgs = received.filter((m) => m.type === "tool_event");
  expect(toolMsgs.length).toBe(1);
  expect((toolMsgs[0] as any).event.agent).toBe("aaa");

  sub.close();
});

test("unsubscribeTools stops delivery", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  const token = hub.subscribeTools("ws", "aaa", (m) => received.push(m));
  hub.broadcastToolEvent("ws", makeEvent({ agent: "aaa" }));
  expect(received.length).toBe(1);

  hub.unsubscribeTools(token);
  hub.broadcastToolEvent("ws", makeEvent({ id: 2, agent: "aaa" }));
  expect(received.length).toBe(1);
});

test("broadcastAgentState reaches all miniapp subscribers unconditionally", () => {
  const hub = new WsHub();
  const received: DaemonToMiniMsg[] = [];
  hub.addMiniappSubscriber("ws", (m) => received.push(m));

  const snapshot: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [{
      agent: "aaa", agent_label: "debugger", parent_agent: "main",
      started_at: 0, current_tool: null,
    }],
  };
  hub.broadcastAgentState("ws", snapshot);

  const msgs = received.filter((m) => m.type === "agent_state");
  expect(msgs.length).toBe(1);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/ws-tool-events.test.ts`
Expected: FAIL — `subscribeTools` / `broadcastToolEvent` (real) / `broadcastAgentState` (real) don't exist; stubs were no-op.

- [ ] **Step 4: Replace stubs with real impl in WsHub**

In `packages/daemon/src/ws/hub.ts`:

1. Add imports at top (if not present):
```typescript
import type { ToolEvent, AgentStateSnapshot } from "@mcp-tg/shared";
```

2. Add state fields inside the `WsHub` class:
```typescript
  private toolSubs = new Map<string, Map<number, { agent: string; send: MiniSend }>>();
  private nextToolSubId = 1;
```

3. Replace the stub methods with real implementations:
```typescript
  subscribeTools(workspaceId: string, agent: string, send: MiniSend): number {
    let m = this.toolSubs.get(workspaceId);
    if (!m) {
      m = new Map();
      this.toolSubs.set(workspaceId, m);
    }
    const id = this.nextToolSubId++;
    m.set(id, { agent, send });
    return id;
  }

  unsubscribeTools(token: number): void {
    for (const m of this.toolSubs.values()) {
      if (m.delete(token)) return;
    }
  }

  broadcastToolEvent(workspaceId: string, event: ToolEvent): void {
    const m = this.toolSubs.get(workspaceId);
    if (!m) return;
    const msg: DaemonToMiniMsg = { type: "tool_event", workspace_id: workspaceId, event };
    for (const { agent, send } of m.values()) {
      if (agent === event.agent) send(msg);
    }
  }

  broadcastAgentState(workspaceId: string, snapshot: AgentStateSnapshot): void {
    const subs = this.mini.get(workspaceId);
    if (!subs) return;
    const msg: DaemonToMiniMsg = { type: "agent_state", snapshot };
    for (const s of subs) s(msg);
  }
```

Remove the old stubs.

- [ ] **Step 5: Wire subscribe/unsubscribe in WS route handler**

In `packages/daemon/src/ws/routes.ts`, locate the miniapp WS message handler (the branch handling client→server messages from miniapp). Add cases for the two new message types.

Example addition (inside the existing message handler; paths may differ — search for `"subscribe"` or where existing client messages are handled):

```typescript
// In the miniapp branch of handlers:
if (data.type === "subscribe_tools" && typeof data.agent === "string") {
  const token = hub.subscribeTools(ctx.workspaceId, data.agent, (m) => {
    ws.send(JSON.stringify(m));
  });
  // Track token on the socket so we can clean up on close:
  (ctx as any)._toolSubTokens ??= new Set<number>();
  (ctx as any)._toolSubTokens.add(token);
  return;
}
if (data.type === "unsubscribe_tools" && typeof data.agent === "string") {
  const tokens = (ctx as any)._toolSubTokens as Set<number> | undefined;
  if (tokens) {
    for (const t of Array.from(tokens)) {
      hub.unsubscribeTools(t);
      tokens.delete(t);
    }
  }
  return;
}
```

Also on `close`, clean up any remaining tokens:
```typescript
const tokens = (ctx as any)._toolSubTokens as Set<number> | undefined;
if (tokens) for (const t of tokens) hub.unsubscribeTools(t);
```

> The `(ctx as any)` escape is acceptable here — the WsCtx type lives in the same file; add a proper typed field if the linter complains.

- [ ] **Step 6: Run tests**

Run: `cd packages/daemon && bun test tests/ws-tool-events.test.ts`
Expected: PASS.

Run: `cd packages/daemon && bun test`
Expected: all green.

- [ ] **Step 7: Commit**

```bash
git add packages/daemon/src/ws/hub.ts packages/daemon/src/ws/routes.ts packages/shared/src/protocol.ts packages/daemon/tests/ws-tool-events.test.ts
git commit -m "feat(daemon): WsHub per-agent tool subs + agent_state broadcast"
```

---

## Task 10: GET endpoints for miniapp

**Files:**
- Modify: `packages/daemon/src/http/routes-tool-events.ts`
- Create: `packages/daemon/tests/tool-events-query.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/daemon/tests/tool-events-query.test.ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { JwtService } from "../src/auth/jwt";
import { WsHub } from "../src/ws/hub";
import { ToolEventsRepo } from "../src/db/tool-events";
import { AgentSessionsRepo } from "../src/db/agent-sessions";
import { StatusEventsRepo } from "../src/db/status-events";
import { toolEventsRoutes } from "../src/http/routes-tool-events";

async function authorized(jwt: JwtService, workspaceId: string): Promise<string> {
  return jwt.sign({ sub: "user", workspace_id: workspaceId, chat_id: "0" });
}

async function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws-1", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route("/api", toolEventsRoutes({
    db, jwt, hub: new WsHub(), hookToken: "secret",
    tools: new ToolEventsRepo(db),
    sessions: new AgentSessionsRepo(db),
    statusEvents: new StatusEventsRepo(db),
  }));
  const token = await authorized(jwt, "ws-1");
  return { app, token, db };
}

test("GET /agent-sessions requires JWT", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces/ws-1/agent-sessions");
  expect(res.status).toBe(401);
});

test("GET /agent-sessions?active=true returns only active", async () => {
  const { app, token, db } = await setup();
  const sessions = new AgentSessionsRepo(db);
  sessions.upsert({ workspaceId: "ws-1", sessionId: "a", agent: "aa" });
  sessions.upsert({ workspaceId: "ws-1", sessionId: "b", agent: "bb" });
  sessions.finish("ws-1", "b", "success", 0);

  const res = await app.request("/api/workspaces/ws-1/agent-sessions?active=true", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { sessions: Array<{ session_id: string }> };
  expect(json.sessions.map((s) => s.session_id)).toEqual(["a"]);
});

test("GET /tool-events?agent filters by agent", async () => {
  const { app, token, db } = await setup();
  const tools = new ToolEventsRepo(db);
  tools.insert({ workspaceId: "ws-1", agent: "aa", toolName: "Bash", phase: "start" });
  tools.insert({ workspaceId: "ws-1", agent: "bb", toolName: "Edit", phase: "start" });
  const res = await app.request("/api/workspaces/ws-1/tool-events?agent=aa", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { events: Array<{ agent: string }> };
  expect(json.events.length).toBe(1);
  expect(json.events[0].agent).toBe("aa");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/daemon && bun test tests/tool-events-query.test.ts`
Expected: FAIL — routes don't exist yet.

- [ ] **Step 3: Extend routes file**

Inside `packages/daemon/src/http/routes-tool-events.ts` `toolEventsRoutes` (after the hook block, before `return app`), add:

```typescript
  app.get("/workspaces/:id/agent-sessions", jwtAuth(deps.jwt), (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const active = c.req.query("active") === "true";
    const sessions = active
      ? deps.sessions.listActive(id)
      : []; // future: listAll if needed
    return c.json({ sessions });
  });

  app.get("/workspaces/:id/tool-events", jwtAuth(deps.jwt), (c) => {
    const id = c.req.param("id");
    if (!workspaces.getById(id)) return c.json({ error: "not found" }, 404);
    const agent = c.req.query("agent");
    const limit = Math.min(parseInt(c.req.query("limit") ?? "50", 10), 200);
    const cursor = c.req.query("cursor") ?? null;
    const page = agent
      ? deps.tools.listByAgent(id, agent, cursor, limit)
      : deps.tools.page(id, cursor, limit);
    return c.json({ events: page.items, next_cursor: page.next_cursor });
  });
```

- [ ] **Step 4: Run tests**

Run: `cd packages/daemon && bun test tests/tool-events-query.test.ts`
Expected: PASS.

Run: `cd packages/daemon && bun test`
Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/http/routes-tool-events.ts packages/daemon/tests/tool-events-query.test.ts
git commit -m "feat(daemon): GET /agent-sessions + /tool-events endpoints"
```

---

## Task 11: Cron wiring + env flag

**Files:**
- Modify: `packages/daemon/src/config/env.ts`
- Modify: `packages/daemon/src/index.ts`

- [ ] **Step 1: Add TTL env**

In `packages/daemon/src/config/env.ts`, extend `DaemonEnv` and `loadEnv`:

```typescript
export interface DaemonEnv {
  botToken: string;
  port: number;
  dataDir: string;
  jwtSecret: string;
  hookToken: string | null;
  toolEventsTtlDays: number;       // NEW
}
```

Inside `loadEnv()`, before `return`:
```typescript
  const toolEventsTtlDays = parseInt(process.env.MCP_TG_TOOL_EVENTS_TTL_DAYS ?? "7", 10);
```

Return:
```typescript
  return { botToken, port, dataDir, jwtSecret, hookToken, toolEventsTtlDays };
```

- [ ] **Step 2: Start cron on boot**

In `packages/daemon/src/index.ts`, add import:
```typescript
import { startToolEventsCleanupCron } from "./db/tool-events-cleanup";
```

In the startup flow (after `runMigrations(db)` and after `env` is loaded), add:
```typescript
const toolEventsCleanup = startToolEventsCleanupCron(db, env.toolEventsTtlDays);
```

On shutdown hook (graceful exit), call `toolEventsCleanup.stop()`.

- [ ] **Step 3: Smoke-test start**

Run: `cd packages/daemon && bun test`
Expected: all green (no new tests; existing boot-path tests should still work).

Optionally start the daemon and verify it doesn't crash:
```
bun run packages/daemon/src/index.ts
```
Expected: "[tool-events-cleanup]" errors NOT logged; daemon runs normally. Ctrl-C to stop.

- [ ] **Step 4: Commit**

```bash
git add packages/daemon/src/config/env.ts packages/daemon/src/index.ts
git commit -m "feat(daemon): start tool_events cleanup cron on boot"
```

---

## Task 12: Miniapp — state hooks

**Files:**
- Modify: `packages/miniapp/src/lib/api.ts`
- Modify: `packages/miniapp/src/lib/ws.ts`
- Create: `packages/miniapp/src/chat/hooks/useAgentState.ts`
- Create: `packages/miniapp/src/chat/hooks/useAgentState.test.ts`
- Create: `packages/miniapp/src/chat/hooks/useAgentTools.ts`
- Create: `packages/miniapp/src/chat/hooks/useAgentTools.test.ts`

- [ ] **Step 1: Extend ApiClient**

In `packages/miniapp/src/lib/api.ts`, add methods. Locate an existing `getTasks` or similar method and mirror its pattern:

```typescript
// Inside ApiClient class:
async getAgentSessions(workspaceId: string, active = true): Promise<AgentSession[]> {
  const res = await this.fetch(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/agent-sessions?active=${active}`,
  );
  const json = (await res.json()) as { sessions: AgentSession[] };
  return json.sessions;
}

async getToolEvents(
  workspaceId: string,
  agent: string,
  limit = 50,
  cursor?: string,
): Promise<{ events: ToolEvent[]; next_cursor: string | null }> {
  const q = new URLSearchParams({ agent, limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  const res = await this.fetch(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/tool-events?${q}`,
  );
  return (await res.json()) as { events: ToolEvent[]; next_cursor: string | null };
}
```

Add imports at top:
```typescript
import type { AgentSession, ToolEvent } from "@mcp-tg/shared";
```

- [ ] **Step 2: Extend LiveClient**

In `packages/miniapp/src/lib/ws.ts`, add methods:

```typescript
subscribeTools(agent: string): void {
  this.ws?.send(JSON.stringify({ type: "subscribe_tools", agent }));
}

unsubscribeTools(agent: string): void {
  this.ws?.send(JSON.stringify({ type: "unsubscribe_tools", agent }));
}
```

- [ ] **Step 3: Write failing test for useAgentState**

```typescript
// packages/miniapp/src/chat/hooks/useAgentState.test.ts
import { expect, test } from "bun:test";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { AgentSession, DaemonToMiniMsg, AgentStateSnapshot } from "@mcp-tg/shared";
import { useAgentState } from "./useAgentState";

function fakeApi(sessions: AgentSession[]) {
  return { getAgentSessions: async () => sessions } as any;
}
function fakeLive() {
  const listeners = new Set<(m: DaemonToMiniMsg) => void>();
  return {
    onMessage: (cb: (m: DaemonToMiniMsg) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emit: (m: DaemonToMiniMsg) => listeners.forEach((l) => l(m)),
  };
}

test("initial snapshot from API, then WS replaces", async () => {
  const api = fakeApi([{
    id: 1, workspace_id: "ws", session_id: "s", agent: "aaa",
    parent_agent: "main", agent_label: "debugger",
    started_at: 0, finished_at: null, stop_reason: null, total_tool_calls: 0,
  }]);
  const live = fakeLive();
  const { result } = renderHook(() => useAgentState(api, live as any, "ws"));
  await waitFor(() => expect(result.current.snapshot?.active_sessions.length).toBe(1));

  const newSnap: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [],
  };
  act(() => live.emit({ type: "agent_state", snapshot: newSnap }));
  await waitFor(() => expect(result.current.snapshot?.active_sessions.length).toBe(0));
});

test("null workspaceId → no fetch, no snapshot", async () => {
  const api = fakeApi([]);
  const live = fakeLive();
  const { result } = renderHook(() => useAgentState(api, live as any, null));
  expect(result.current.snapshot).toBeNull();
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `cd packages/miniapp && bun test src/chat/hooks/useAgentState.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 5: Write useAgentState hook**

```typescript
// packages/miniapp/src/chat/hooks/useAgentState.ts
import { useEffect, useState } from "react";
import type { AgentStateSnapshot } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useAgentState(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
): { snapshot: AgentStateSnapshot | null } {
  const [snapshot, setSnapshot] = useState<AgentStateSnapshot | null>(null);

  useEffect(() => {
    if (!workspaceId) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    api.getAgentSessions(workspaceId, true).then((sessions) => {
      if (cancelled) return;
      setSnapshot({
        workspace_id: workspaceId,
        active_sessions: sessions.map((s) => ({
          agent: s.agent,
          agent_label: s.agent_label,
          parent_agent: s.parent_agent,
          started_at: s.started_at,
          current_tool: null,
        })),
      });
    });
    const off = live.onMessage((m) => {
      if (m.type === "agent_state" && m.snapshot.workspace_id === workspaceId) {
        setSnapshot(m.snapshot);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [api, live, workspaceId]);

  return { snapshot };
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd packages/miniapp && bun test src/chat/hooks/useAgentState.test.ts`
Expected: PASS.

- [ ] **Step 7: Write failing test for useAgentTools**

```typescript
// packages/miniapp/src/chat/hooks/useAgentTools.test.ts
import { expect, test } from "bun:test";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ToolEvent, DaemonToMiniMsg } from "@mcp-tg/shared";
import { useAgentTools } from "./useAgentTools";

function makeEvent(overrides: Partial<ToolEvent> = {}): ToolEvent {
  return {
    id: 1, workspace_id: "ws", correlation_id: null,
    agent: "aaa", parent_agent: null, agent_label: null,
    tool_name: "Bash", args_summary: null, phase: "start",
    duration_ms: null, detail: null, is_important: true, created_at: 0,
    ...overrides,
  };
}

function fakeApi(initial: ToolEvent[]) {
  return {
    getToolEvents: async () => ({ events: initial, next_cursor: null }),
  } as any;
}
function fakeLive() {
  let subbed: string | null = null;
  const listeners = new Set<(m: DaemonToMiniMsg) => void>();
  return {
    subscribeTools: (a: string) => { subbed = a; },
    unsubscribeTools: () => { subbed = null; },
    onMessage: (cb: (m: DaemonToMiniMsg) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emit: (m: DaemonToMiniMsg) => listeners.forEach((l) => l(m)),
    get subbed() { return subbed; },
  };
}

test("loads initial events via API and subscribes to agent", async () => {
  const api = fakeApi([makeEvent({ id: 1 })]);
  const live = fakeLive();
  const { result } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
  await waitFor(() => expect(result.current.events.length).toBe(1));
  expect(live.subbed).toBe("aaa");
});

test("appends live tool_events for this agent, ignores others", async () => {
  const api = fakeApi([]);
  const live = fakeLive();
  const { result } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
  await waitFor(() => expect(result.current.events.length).toBe(0));

  act(() => live.emit({ type: "tool_event", workspace_id: "ws", event: makeEvent({ id: 2, agent: "aaa" }) }));
  act(() => live.emit({ type: "tool_event", workspace_id: "ws", event: makeEvent({ id: 3, agent: "bbb" }) }));
  await waitFor(() => expect(result.current.events.length).toBe(1));
  expect(result.current.events[0]!.id).toBe(2);
});

test("unsubscribes on unmount", async () => {
  const api = fakeApi([]);
  const live = fakeLive();
  const { unmount } = renderHook(() => useAgentTools(api, live as any, "ws", "aaa"));
  await waitFor(() => expect(live.subbed).toBe("aaa"));
  unmount();
  expect(live.subbed).toBe(null);
});
```

- [ ] **Step 8: Run test to verify it fails**

Run: `cd packages/miniapp && bun test src/chat/hooks/useAgentTools.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 9: Write useAgentTools**

```typescript
// packages/miniapp/src/chat/hooks/useAgentTools.ts
import { useEffect, useState } from "react";
import type { ToolEvent } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useAgentTools(
  api: ApiClient,
  live: LiveClient,
  workspaceId: string | null,
  agent: string | null,
): { events: ToolEvent[] } {
  const [events, setEvents] = useState<ToolEvent[]>([]);

  useEffect(() => {
    if (!workspaceId || !agent) {
      setEvents([]);
      return;
    }
    let cancelled = false;
    api.getToolEvents(workspaceId, agent, 50).then((page) => {
      if (cancelled) return;
      setEvents(page.events.slice().reverse());
    });
    live.subscribeTools(agent);
    const off = live.onMessage((m) => {
      if (m.type === "tool_event" && m.event.agent === agent) {
        setEvents((prev) => [...prev, m.event]);
      }
    });
    return () => {
      cancelled = true;
      live.unsubscribeTools(agent);
      off();
    };
  }, [api, live, workspaceId, agent]);

  return { events };
}
```

- [ ] **Step 10: Run tests**

Run: `cd packages/miniapp && bun test src/chat/hooks/`
Expected: all green.

- [ ] **Step 11: Commit**

```bash
git add packages/miniapp/src/lib/api.ts packages/miniapp/src/lib/ws.ts packages/miniapp/src/chat/hooks/useAgentState.ts packages/miniapp/src/chat/hooks/useAgentState.test.ts packages/miniapp/src/chat/hooks/useAgentTools.ts packages/miniapp/src/chat/hooks/useAgentTools.test.ts
git commit -m "feat(miniapp): useAgentState + useAgentTools hooks"
```

---

## Task 13: Miniapp UI — StickyStatusBar + AgentBubble + ToolChip extension

**Files:**
- Create: `packages/miniapp/src/chat/StickyStatusBar.tsx`
- Create: `packages/miniapp/src/chat/StickyStatusBar.test.tsx`
- Create: `packages/miniapp/src/chat/AgentBubble.tsx`
- Create: `packages/miniapp/src/chat/AgentBubble.test.tsx`
- Modify: `packages/miniapp/src/chat/ToolChip.tsx`
- Modify: `packages/miniapp/src/chat/Chat.tsx`

- [ ] **Step 1: Failing test for StickyStatusBar**

```typescript
// packages/miniapp/src/chat/StickyStatusBar.test.tsx
import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { AgentStateSnapshot } from "@mcp-tg/shared";
import { StickyStatusBar } from "./StickyStatusBar";
import { lightTheme } from "./lib/theme";

test("hidden when active_sessions is empty", () => {
  const snap: AgentStateSnapshot = { workspace_id: "ws", active_sessions: [] };
  const { container } = render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(container.firstChild).toBeNull();
});

test("single agent shows label + current tool", () => {
  const snap: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [{
      agent: "aaa", agent_label: "debugger", parent_agent: "main",
      started_at: 0,
      current_tool: { tool_name: "Bash", args_summary: "pytest", started_at: 0 },
    }],
  };
  render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(screen.getByText(/debugger/)).toBeDefined();
  expect(screen.getByText(/Bash/)).toBeDefined();
});

test("multiple agents shows aggregate count", () => {
  const snap: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [
      { agent: "a", agent_label: null, parent_agent: null, started_at: 0, current_tool: null },
      { agent: "b", agent_label: "debugger", parent_agent: "main", started_at: 0, current_tool: null },
      { agent: "c", agent_label: "frontend", parent_agent: "main", started_at: 0, current_tool: null },
    ],
  };
  render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(screen.getByText(/2 subagents/)).toBeDefined();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd packages/miniapp && bun test src/chat/StickyStatusBar.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Write StickyStatusBar**

```typescript
// packages/miniapp/src/chat/StickyStatusBar.tsx
import type { AgentStateSnapshot } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export interface StickyStatusBarProps {
  snapshot: AgentStateSnapshot | null;
  theme: ChatTheme;
}

export function StickyStatusBar({ snapshot, theme }: StickyStatusBarProps) {
  if (!snapshot || snapshot.active_sessions.length === 0) return null;

  const n = snapshot.active_sessions.length;
  let text: string;
  if (n === 1) {
    const s = snapshot.active_sessions[0]!;
    const label = s.agent_label ?? "main";
    const tool = s.current_tool
      ? `${s.current_tool.tool_name}${s.current_tool.args_summary ? " · " + s.current_tool.args_summary : ""}`
      : "thinking…";
    text = `${label}: ${tool}`;
  } else {
    const main = snapshot.active_sessions.find((s) => s.parent_agent == null || s.parent_agent === "main");
    const subCount = main ? n - 1 : n;
    text = `main + ${subCount} subagents`;
  }

  return (
    <div
      style={{
        position: "sticky",
        top: 0,
        zIndex: 10,
        background: theme.bg2,
        borderBottom: `1px solid ${theme.border}`,
        padding: "6px 10px",
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        color: theme.text,
      }}
      data-testid="sticky-status-bar"
    >
      <span
        style={{
          width: 6, height: 6, borderRadius: "50%",
          background: theme.accent,
          animation: "mcp-pulse 1.4s infinite",
        }}
      />
      <span>{text}</span>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify pass**

Run: `cd packages/miniapp && bun test src/chat/StickyStatusBar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Failing test for AgentBubble**

```typescript
// packages/miniapp/src/chat/AgentBubble.test.tsx
import { expect, test } from "bun:test";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { AgentSession, ToolEvent } from "@mcp-tg/shared";
import { AgentBubble } from "./AgentBubble";
import { lightTheme } from "./lib/theme";

const api = {
  getToolEvents: async () => ({
    events: [
      { id: 1, workspace_id: "ws", correlation_id: null, agent: "aaa",
        parent_agent: "main", agent_label: "debugger", tool_name: "Bash",
        args_summary: "pytest", phase: "done", duration_ms: 1200, detail: null,
        is_important: true, created_at: 1 } as ToolEvent,
      { id: 2, workspace_id: "ws", correlation_id: null, agent: "aaa",
        parent_agent: "main", agent_label: "debugger", tool_name: "Read",
        args_summary: "file.ts", phase: "done", duration_ms: 50, detail: null,
        is_important: false, created_at: 2 } as ToolEvent,
    ],
    next_cursor: null,
  }),
} as any;
const live = {
  subscribeTools: () => {}, unsubscribeTools: () => {},
  onMessage: () => () => {},
} as any;

function session(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    id: 1, workspace_id: "ws", session_id: "sess_abcdef12", agent: "aaa",
    parent_agent: "main", agent_label: "debugger",
    started_at: 0, finished_at: 1000, stop_reason: "success", total_tool_calls: 12,
    ...overrides,
  };
}

test("collapsed shows summary with tool count + duration", () => {
  render(<AgentBubble session={session()} api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  expect(screen.getByText(/debugger/)).toBeDefined();
  expect(screen.getByText(/12 tools/)).toBeDefined();
});

test("click expands and shows important tools; unimportant hidden until toggle", async () => {
  render(<AgentBubble session={session()} api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  fireEvent.click(screen.getByTestId("agent-bubble-header"));
  await waitFor(() => expect(screen.getByText(/Bash/)).toBeDefined());
  expect(screen.queryByText(/Read/)).toBeNull();
  fireEvent.click(screen.getByTestId("agent-bubble-toggle-unimportant"));
  await waitFor(() => expect(screen.getByText(/Read/)).toBeDefined());
});

test("active session (finished_at null) auto-expands", async () => {
  render(<AgentBubble session={session({ finished_at: null, stop_reason: null })}
    api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  await waitFor(() => expect(screen.getByText(/Bash/)).toBeDefined());
});
```

- [ ] **Step 6: Run to verify fail**

Run: `cd packages/miniapp && bun test src/chat/AgentBubble.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 7: Write AgentBubble**

```typescript
// packages/miniapp/src/chat/AgentBubble.tsx
import { useMemo, useState } from "react";
import type { AgentSession } from "@mcp-tg/shared";
import { useAgentTools } from "./hooks/useAgentTools";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import type { ChatTheme } from "./lib/theme";
import { ToolChip } from "./ToolChip";

export interface AgentBubbleProps {
  session: AgentSession;
  api: ApiClient;
  live: LiveClient;
  workspaceId: string;
  theme: ChatTheme;
}

export function AgentBubble({ session, api, live, workspaceId, theme }: AgentBubbleProps) {
  const isActive = session.finished_at == null;
  const [expanded, setExpanded] = useState(isActive);
  const [showUnimportant, setShowUnimportant] = useState(false);
  const { events } = useAgentTools(api, live, expanded ? workspaceId : null, expanded ? session.agent : null);

  const { important, unimportant } = useMemo(() => {
    const i: typeof events = [];
    const u: typeof events = [];
    for (const e of events) (e.is_important ? i : u).push(e);
    return { important: i, unimportant: u };
  }, [events]);

  const label = session.agent_label ?? "agent";
  const status = isActive
    ? "running"
    : session.stop_reason === "success" ? "✓" : session.stop_reason === "error" ? "✗" : "…";
  const duration = session.finished_at
    ? ((session.finished_at - session.started_at) / 1000).toFixed(1) + "s"
    : "";

  return (
    <div style={{
      border: `1px solid ${theme.border}`,
      borderRadius: 10,
      margin: "6px 0",
      background: theme.bg2,
      overflow: "hidden",
    }}>
      <div
        data-testid="agent-bubble-header"
        onClick={() => setExpanded((e) => !e)}
        style={{
          padding: "8px 10px",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 12,
          color: theme.text,
        }}
      >
        <span>{expanded ? "▾" : "▸"}</span>
        <strong>{label}#{session.agent}</strong>
        <span>{status}</span>
        <span style={{ marginLeft: "auto", opacity: 0.7 }}>
          {session.total_tool_calls} tools{duration ? " · " + duration : ""}
        </span>
      </div>
      {expanded && (
        <div style={{ padding: "6px 10px", borderTop: `1px solid ${theme.border}`, display: "flex", flexDirection: "column", gap: 4 }}>
          {important.map((e) => (
            <ToolChip key={e.id} tool={{ ...e, args_summary: e.args_summary ?? undefined, duration_ms: e.duration_ms ?? undefined } as any} theme={theme} />
          ))}
          {unimportant.length > 0 && (
            <>
              <button
                data-testid="agent-bubble-toggle-unimportant"
                onClick={() => setShowUnimportant((s) => !s)}
                style={{
                  alignSelf: "flex-start",
                  background: "transparent",
                  border: `1px dashed ${theme.border}`,
                  color: theme.textMuted,
                  fontSize: 11,
                  padding: "3px 8px",
                  cursor: "pointer",
                  borderRadius: 6,
                }}
              >
                {showUnimportant ? "hide" : `show ${unimportant.length} more`}
              </button>
              {showUnimportant && unimportant.map((e) => (
                <ToolChip key={e.id} tool={{ ...e, args_summary: e.args_summary ?? undefined, duration_ms: e.duration_ms ?? undefined } as any} theme={theme} />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 8: Extend ToolChip**

Read `packages/miniapp/src/chat/ToolChip.tsx` (it's already short). Modify to render `agent_label` if present. The `ToolEvent` type (as we're now passing the `ToolEvent` shape into it) has `agent_label`. Update the component signature and render:

Replace the component body to include:
```typescript
      {tool.agent_label && <span style={{ fontSize: 10.5, opacity: 0.8 }}>{tool.agent_label}</span>}
```

Place it right after `<AgentPill agent={tool.agent} />`. Update the `ToolChipProps` type and imports so `tool` can accept `agent_label?: string | null`.

If `ToolChip` currently takes the old daemon-local `ToolEvent` interface, widen it or create an adapter — the minimum viable shape is `{ agent, agent_label?, tool_name, args_summary?, phase, duration_ms? }`.

- [ ] **Step 9: Run tests**

Run: `cd packages/miniapp && bun test src/chat/AgentBubble.test.tsx src/chat/StickyStatusBar.test.tsx`
Expected: all green.

- [ ] **Step 10: Mount into Chat.tsx**

Read `packages/miniapp/src/chat/Chat.tsx`. Find the top-level render container. Add near the top, above the message feed:

```typescript
import { StickyStatusBar } from "./StickyStatusBar";
import { useAgentState } from "./hooks/useAgentState";
```

In the component function (after hooks):
```typescript
const { snapshot: agentSnapshot } = useAgentState(api, live, workspaceId);
```

In JSX, above the scroll container:
```tsx
<StickyStatusBar snapshot={agentSnapshot} theme={theme} />
```

For AgentBubble rendering in feed: this integration can be done in Task 14 (wiring into the existing `MessageFeed`). For now, the bar alone is the minimum visible slice.

- [ ] **Step 11: Smoke — browser check**

Run the daemon and miniapp:
```
bun run packages/daemon/src/index.ts &
cd packages/miniapp && bun run dev
```
Open the miniapp in browser. With no active sessions, the bar should be invisible. (Live test requires Task 14 hook install; bar will stay invisible until something POSTs to `/hook/tool-events`.)

If you can't smoke-test (no bot configured), skip this step and rely on unit tests.

- [ ] **Step 12: Commit**

```bash
git add packages/miniapp/src/chat/StickyStatusBar.tsx packages/miniapp/src/chat/StickyStatusBar.test.tsx packages/miniapp/src/chat/AgentBubble.tsx packages/miniapp/src/chat/AgentBubble.test.tsx packages/miniapp/src/chat/ToolChip.tsx packages/miniapp/src/chat/Chat.tsx
git commit -m "feat(miniapp): StickyStatusBar + AgentBubble + ToolChip.agent_label"
```

---

## Task 14: Hook script + configure skill integration

**Files:**
- Create: `plugin/hooks/tool-events.sh`
- Modify: `plugin/commands/mcp-telegram-configure.md` (or equivalent configure skill source)

> The configure skill content lives under `plugin/` — find it via `grep -r "mcp-telegram:configure" plugin/`. The path shown is illustrative; use the actual file that implements the configure skill.

- [ ] **Step 1: Write the hook shim**

```bash
#!/usr/bin/env bash
# plugin/hooks/tool-events.sh
# Reads Claude Code hook JSON from stdin, augments with event+workspace_slug,
# POSTs to the local daemon.

set -eu

: "${MCP_TG_DAEMON_PORT:=17080}"
: "${MCP_TG_HOOK_TOKEN:?MCP_TG_HOOK_TOKEN not set}"
: "${MCP_TG_WORKSPACE_SLUG:?MCP_TG_WORKSPACE_SLUG not set}"

# First positional arg is the event name: PreToolUse | PostToolUse | SubagentStop
EVENT="${1:-unknown}"

# Pipe stdin through jq to wrap + inject fields.
jq -c --arg event "$EVENT" --arg slug "$MCP_TG_WORKSPACE_SLUG" \
   '. + { event: $event, workspace_slug: $slug }' \
  | curl -s -o /dev/null \
      -X POST "http://localhost:${MCP_TG_DAEMON_PORT}/api/hook/tool-events" \
      -H "x-mcp-tg-hook-token: ${MCP_TG_HOOK_TOKEN}" \
      -H "content-type: application/json" \
      --max-time 2 \
      -d @- \
  || true  # never block the hook on network failure
```

Make it executable:
```bash
chmod +x plugin/hooks/tool-events.sh
```

- [ ] **Step 2: Test the script manually**

With the daemon running:
```bash
MCP_TG_HOOK_TOKEN=$(cat ~/.mcp-tg/.env | grep HOOK_TOKEN | cut -d= -f2) \
MCP_TG_WORKSPACE_SLUG=your-slug \
echo '{"session_id":"sess_test12345","tool_name":"Bash","tool_use_id":"t1","tool_input":{"command":"echo hi"}}' \
| plugin/hooks/tool-events.sh PreToolUse
```
Expected: no output, daemon logs/DB shows a new `tool_events` row.

- [ ] **Step 3: Find the configure skill**

Run: `grep -rln "mcp-telegram:configure\|/mcp-telegram:configure" plugin/`
Read the matching file(s). The configure skill is a Markdown command with instructions for Claude to execute.

- [ ] **Step 4: Extend configure skill with hook installation step**

Add a section to the configure skill that, when the user confirms, merges hook entries into `~/.claude/settings.json`. The merge must be idempotent (check for existing entries first).

Settings.json hook entry shape (as of current Claude Code hook schema):
```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "/absolute/path/to/plugin/hooks/tool-events.sh PreToolUse"
          }
        ]
      }
    ],
    "PostToolUse": [ { "matcher": "", "hooks": [ { "type": "command", "command": "/absolute/path/to/plugin/hooks/tool-events.sh PostToolUse" } ] } ],
    "SubagentStop": [ { "matcher": "", "hooks": [ { "type": "command", "command": "/absolute/path/to/plugin/hooks/tool-events.sh SubagentStop" } ] } ]
  }
}
```

The skill prompt should:
1. Resolve the absolute path to `plugin/hooks/tool-events.sh`.
2. Read `~/.claude/settings.json` (if missing, start with `{}`).
3. Merge the three hook entries (preserve existing user hooks; deduplicate by command string).
4. Ensure env vars `MCP_TG_HOOK_TOKEN`, `MCP_TG_WORKSPACE_SLUG`, `MCP_TG_DAEMON_PORT` are exported in the user's shell profile (or included via `env` on each hook entry if the schema supports it — verify against current Claude Code docs).
5. Confirm success with a test: run `/mcp-telegram:configure --verify-hooks` that sends a fake PreToolUse payload and checks daemon response.

Write the skill prose in Russian (matches existing mcp-telegram skills). Pull the existing configure skill's tone/format as a template.

- [ ] **Step 5: Manual end-to-end smoke**

1. Run daemon + miniapp.
2. Run `/mcp-telegram:configure` → answer "yes" to hook install.
3. Restart Claude Code (or reload settings).
4. In Claude Code, trigger any `Bash` or `Edit` tool (e.g., ask it to run `ls`).
5. Open miniapp. Sticky bar should show `main: Bash · ls` for the duration of the call.
6. Trigger `Agent(subagent_type=debugger, ...)` via a test task. Bar updates to `main + 1 subagent`.
7. After sub-agent finishes, bar returns to idle state.

- [ ] **Step 6: Commit**

```bash
git add plugin/hooks/tool-events.sh plugin/commands/mcp-telegram-configure.md
git commit -m "feat(plugin): install Claude Code hooks via /mcp-telegram:configure"
```

---

## Task 15: E2E smoke extension

**Files:**
- Modify: `packages/daemon/tests/e2e-smoke.test.ts`

- [ ] **Step 1: Add scenario to existing smoke test**

Locate the existing `e2e-smoke.test.ts`. Append a test that exercises the full hook → DB → WS path:

```typescript
test("sub-agent lifecycle: PreToolUse(Task) → child tool calls → SubagentStop updates agent_state", async () => {
  // Reuse the setup from existing smoke tests — minimal variant:
  const db = new Database(":memory:");
  runMigrations(db);
  new WorkspacesRepo(db).upsertOnConnect({
    id: "ws", name: "w", projectPath: "/p", sessionToken: "t",
  });
  const hub = new WsHub();
  const jwt = new JwtService("jwt-secret-32-bytes-aaaaaaaaaaaaaaaa");
  const app = new Hono();
  app.route("/api", toolEventsRoutes({
    db, jwt, hub, hookToken: "secret",
    tools: new ToolEventsRepo(db),
    sessions: new AgentSessionsRepo(db),
    statusEvents: new StatusEventsRepo(db),
  }));

  const sub = {
    messages: [] as DaemonToMiniMsg[],
    send: (m: DaemonToMiniMsg) => sub.messages.push(m),
  };
  hub.addMiniappSubscriber("ws", sub.send);

  async function hook(body: any) {
    return app.request("/api/hook/tool-events", {
      method: "POST",
      headers: { "content-type": "application/json", "x-mcp-tg-hook-token": "secret" },
      body: JSON.stringify(body),
    });
  }

  // main issues Task
  await hook({ event: "PreToolUse", workspace_slug: "ws", session_id: "main",
    tool_name: "Task", tool_use_id: "t1",
    tool_input: { subagent_type: "debugger", description: "find bug" } });
  // child PreToolUse
  await hook({ event: "PreToolUse", workspace_slug: "ws", session_id: "child",
    parent_session_id: "main", agent_label: "debugger",
    tool_name: "Bash", tool_use_id: "c1", tool_input: { command: "pytest" } });
  // child PostToolUse
  await hook({ event: "PostToolUse", workspace_slug: "ws", session_id: "child",
    parent_session_id: "main", agent_label: "debugger",
    tool_name: "Bash", tool_use_id: "c1",
    tool_input: { command: "pytest" }, tool_response: { output: "pass" },
    duration_ms: 1200 });
  // SubagentStop
  await hook({ event: "SubagentStop", workspace_slug: "ws", session_id: "child",
    stop_reason: "success", total_tool_calls: 1 });

  // Final agent_state should have no active debugger child (main remains active).
  const states = sub.messages.filter((m) => m.type === "agent_state");
  expect(states.length).toBeGreaterThan(0);
  const last = states[states.length - 1] as any;
  expect(last.snapshot.active_sessions.some((s: any) => s.agent === "child".slice(-8))).toBe(false);

  // DB-level: child session is finished.
  const childSession = new AgentSessionsRepo(db).getBySessionId("ws", "child");
  expect(childSession?.finished_at).toBeGreaterThan(0);
  expect(childSession?.stop_reason).toBe("success");

  // tool_events count: main/Task start + child/Bash start + child/Bash done = 3
  const events = db.query("SELECT * FROM tool_events ORDER BY id").all() as any[];
  expect(events.length).toBe(3);
});
```

Add imports at the top of the smoke file as needed (many are already there).

- [ ] **Step 2: Run smoke**

Run: `cd packages/daemon && bun test tests/e2e-smoke.test.ts`
Expected: new test green; existing tests untouched.

- [ ] **Step 3: Run full suite**

Run: `cd packages/daemon && bun test && cd ../shared && bun test && cd ../miniapp && bun test`
Expected: everything green.

- [ ] **Step 4: Commit**

```bash
git add packages/daemon/tests/e2e-smoke.test.ts
git commit -m "test(daemon): e2e smoke for sub-agent lifecycle via hook endpoint"
```

---

## Self-review notes

- **Spec coverage:** every section of the design has a task (migration → 1; types → 2; classifiers → 3+4; repos → 5+6; cleanup → 7; hook → 8; WS → 9; query endpoints → 10; cron → 11; UI state → 12; UI components → 13; hook install → 14; e2e → 15).
- **Types consistency:** `ToolEvent` / `AgentSession` / `AgentStateSnapshot` names stable across all tasks; `ActiveAgentEntry` defined once in Task 2 and reused in hooks + UI. `agent_label` is `string | null` everywhere. `is_important` is boolean in `ToolEvent` shared type but stored as `0|1` in SQLite — route handler converts on write/read (Task 8).
- **Edge cases covered:** hookToken disabled → 404 (Task 8); unknown workspace → 404 (Task 8); missing `parent_session_id` → fallback "main" (Task 8); empty active sessions → sticky bar hidden (Task 13); unimportant tool collapse in bubble (Task 13).
- **Commits:** one per task, message format matches repo's `feat(scope):` style.
- **Manual smoke step (Task 13 step 11, Task 14 step 5):** explicit fallback "if you can't run the daemon, skip — unit tests cover it".

---

## Implementation order enforcement

Tasks must run in listed order because:
- Task 2 types are imported by Tasks 3–13.
- Task 5 ToolEventsRepo schema is used by Task 7 cleanup.
- Task 8 route needs stubs from the start of Task 9; that's why Task 8 step 4 adds no-op stubs first.
- Task 13 UI imports hooks from Task 12.

If you dispatch subagents per task, Task 8 and Task 9 have tight coupling — consider running them in a single subagent, or accept the stub-then-replace pattern in step 4 of Task 8.
