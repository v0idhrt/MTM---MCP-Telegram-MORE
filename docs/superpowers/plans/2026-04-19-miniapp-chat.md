# MiniApp Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the placeholder Chat tab in MiniApp with a hybrid chat-feed: live messages interleaved with tool-event chips, sticky live status pill, two-way attachments, inline approvals, GFM markdown.

**Architecture:** SQLite-backed message + tool_event tables; new daemon HTTP endpoints (`messages`, `send`, `uploads`, `files/:id`, `approvals/decide`); extended WS protocol with `chat_event` / `approval_event` discriminated unions; React modular `chat/` folder with `useChatHistory` hook as single store.

**Tech Stack:** Bun + SQLite + Hono (daemon), React 18 + Vite (miniapp), `valibot` (runtime types), `react-virtuoso` (feed), `marked` + `dompurify` + `shiki` (markdown).

**Spec:** `docs/superpowers/specs/2026-04-19-miniapp-chat-design.md`

---

## File Structure

### New files
```
packages/daemon/src/db/migrations/003_chat.sql
packages/daemon/src/db/tool-events.ts
packages/daemon/src/uploads.ts
packages/daemon/src/http/routes-chat.ts
packages/daemon/src/http/routes-uploads.ts
packages/daemon/src/http/routes-files.ts
packages/daemon/src/chat/dispatcher.ts
packages/shared/src/chat.ts
packages/miniapp/src/chat/Chat.tsx
packages/miniapp/src/chat/LivePill.tsx
packages/miniapp/src/chat/MessageFeed.tsx
packages/miniapp/src/chat/MessageBubble.tsx
packages/miniapp/src/chat/ToolChip.tsx
packages/miniapp/src/chat/ApprovalCard.tsx
packages/miniapp/src/chat/Composer.tsx
packages/miniapp/src/chat/AttachmentTile.tsx
packages/miniapp/src/chat/MarkdownView.tsx
packages/miniapp/src/chat/AgentPill.tsx
packages/miniapp/src/chat/hooks/useChatHistory.ts
packages/miniapp/src/chat/hooks/useChatSend.ts
packages/miniapp/src/chat/hooks/useApprovals.ts
packages/miniapp/src/chat/lib/agentColor.ts
packages/miniapp/src/chat/lib/theme.ts
```

### Modified files
```
packages/shared/src/protocol.ts          add chat / approval events
packages/shared/src/index.ts             re-export chat
packages/daemon/src/db/messages.ts       add correlation_id + source columns; helpers
packages/daemon/src/db/migrations.ts     register 003
packages/daemon/src/ws/hub.ts            broadcastChatEvent / broadcastApproval
packages/daemon/src/bot/router.ts        accept source='miniapp'; expose dispatch
packages/daemon/src/bot/bot.ts           reply() returns message rows for broadcast; insert outbound to messages with correlation
packages/daemon/src/approvals.ts         emit WS approval.pending / resolved
packages/daemon/src/http/routes-approvals.ts  add jwt-auth chat-side endpoints
packages/daemon/src/http/server.ts       wire new routes
packages/daemon/src/index.ts             pass deps to wiring
packages/miniapp/src/lib/api.ts          add new endpoints
packages/miniapp/src/lib/ws.ts           support last_seen_id resub
packages/miniapp/src/tabs/Chat.tsx       re-export from chat/Chat
packages/miniapp/package.json            add deps
```

---

## SLICE 1 — Schema & shared types

### Task 1.1: Add chat columns + tool_events table

**Files:**
- Create: `packages/daemon/src/db/migrations/003_chat.sql`
- Modify: `packages/daemon/src/db/migrations.ts`
- Test: `packages/daemon/tests/migrations.test.ts`

- [ ] **Step 1: Inspect current migration runner**

Run: `cat packages/daemon/src/db/migrations.ts`
Note how migrations are registered (likely an array of files or names).

- [ ] **Step 2: Write failing test that schema_version=3 and tool_events exists**

Append to `packages/daemon/tests/migrations.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";

describe("003_chat migration", () => {
  it("adds tool_events table and chat columns to messages", () => {
    const db = new Database(":memory:");
    runMigrations(db);

    const ver = db.query<{ value: string }, []>(
      "SELECT value FROM config WHERE key='schema_version'",
    ).get();
    expect(ver?.value).toBe("3");

    const cols = db.query<{ name: string }, []>(
      "PRAGMA table_info(messages)",
    ).all();
    const names = cols.map((c) => c.name);
    expect(names).toContain("correlation_id");
    expect(names).toContain("source");

    const te = db.query<{ name: string }, []>(
      "PRAGMA table_info(tool_events)",
    ).all();
    expect(te.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 3: Run test, expect FAIL**

Run: `cd packages/daemon && bun test tests/migrations.test.ts`
Expected: FAIL — schema_version is "2", `correlation_id` not in messages.

- [ ] **Step 4: Create the migration file**

Write `packages/daemon/src/db/migrations/003_chat.sql`:

```sql
ALTER TABLE messages ADD COLUMN correlation_id TEXT;
ALTER TABLE messages ADD COLUMN source TEXT NOT NULL DEFAULT 'tg';
CREATE INDEX IF NOT EXISTS idx_messages_workspace_created ON messages(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_correlation ON messages(correlation_id);

CREATE TABLE IF NOT EXISTS tool_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  correlation_id TEXT,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  tool_name TEXT NOT NULL,
  args_summary TEXT,
  phase TEXT NOT NULL CHECK (phase IN ('start','progress','done','error')),
  duration_ms INTEGER,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tool_events_workspace_created ON tool_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_events_correlation ON tool_events(correlation_id);

CREATE TABLE IF NOT EXISTS uploads (
  file_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  name TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('tg','miniapp','agent')),
  workspace_id TEXT,
  created_at INTEGER NOT NULL
);

UPDATE config SET value = '3' WHERE key = 'schema_version';
```

- [ ] **Step 5: Register the migration**

Verify `migrations.ts` picks up `003_chat.sql` (likely scans the dir). If it uses a hardcoded list, add `"003_chat.sql"`.

- [ ] **Step 6: Run test, expect PASS**

Run: `cd packages/daemon && bun test tests/migrations.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/daemon/src/db/migrations/003_chat.sql packages/daemon/src/db/migrations.ts packages/daemon/tests/migrations.test.ts
git commit -m "feat(daemon): add 003_chat migration (messages columns + tool_events + uploads)"
```

---

### Task 1.2: Extend MessagesRepo with correlation/source/listing

**Files:**
- Modify: `packages/daemon/src/db/messages.ts`
- Test: `packages/daemon/tests/messages-repo.test.ts` (create)

- [ ] **Step 1: Write failing test for new repo methods**

Create `packages/daemon/tests/messages-repo.test.ts`:

```typescript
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
    const second = repo.page("w1", first.next_cursor, 10);
    expect(second.items.length).toBe(2);
  });
});
```

- [ ] **Step 2: Run, expect FAIL (methods missing)**

Run: `cd packages/daemon && bun test tests/messages-repo.test.ts`
Expected: FAIL — `source` / `correlationId` not accepted, `findByCorrelation` / `page` missing.

- [ ] **Step 3: Update MessagesRepo**

Replace the file `packages/daemon/src/db/messages.ts` with:

```typescript
import { Database } from "bun:sqlite";

export type MessageSource = "tg" | "miniapp" | "agent";

interface InboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  userText?: string;
  filesJson?: string;
  replyToTgId?: number;
  source?: MessageSource;
  correlationId?: string;
}

interface OutboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  replyToTgId?: number;
  correlationId?: string;
}

export interface MessageRow {
  id: number;
  workspace_id: string;
  direction: "inbound" | "outbound";
  chat_id: string;
  tg_message_id: number | null;
  text: string | null;
  files_json: string | null;
  agent: string | null;
  reply_to_tg_id: number | null;
  source: MessageSource;
  correlation_id: string | null;
  created_at: number;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export class MessagesRepo {
  constructor(private db: Database) {}

  insertInbound(i: InboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, reply_to_tg_id, source, correlation_id, created_at)
       VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId, i.chatId, i.tgMessageId,
        i.userText ?? null, i.filesJson ?? null, i.replyToTgId ?? null,
        i.source ?? "tg", i.correlationId ?? null, Date.now(),
      ],
    );
    return Number(r.lastInsertRowid);
  }

  insertOutbound(o: OutboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, agent, reply_to_tg_id, source, correlation_id, created_at)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, 'agent', ?, ?)`,
      [
        o.workspaceId, o.chatId, o.tgMessageId,
        o.text ?? null, o.filesJson ?? null, o.agent, o.replyToTgId ?? null,
        o.correlationId ?? null, Date.now(),
      ],
    );
    return Number(r.lastInsertRowid);
  }

  findByCorrelation(correlationId: string): MessageRow | null {
    return (
      this.db
        .query<MessageRow, [string]>(
          "SELECT * FROM messages WHERE correlation_id = ? LIMIT 1",
        )
        .get(correlationId) ?? null
    );
  }

  byId(id: number): MessageRow | null {
    return (
      this.db
        .query<MessageRow, [number]>("SELECT * FROM messages WHERE id = ?")
        .get(id) ?? null
    );
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<MessageRow> {
    const cap = Math.max(1, Math.min(limit, 200));
    const where = cursor
      ? "WHERE workspace_id = ? AND id < ?"
      : "WHERE workspace_id = ?";
    const args: (string | number)[] = cursor
      ? [workspaceId, Number(cursor)]
      : [workspaceId];
    const rows = this.db
      .query<MessageRow, never[]>(
        `SELECT * FROM messages ${where} ORDER BY id DESC LIMIT ${cap + 1}`,
      )
      .all(...args as never[]);
    const ordered = rows.slice(0, cap).reverse();
    const next = rows.length > cap ? String(rows[cap - 1]!.id) : null;
    return { items: ordered, next_cursor: next };
  }

  listByWorkspace(workspaceId: string, limit: number): MessageRow[] {
    return this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(workspaceId, limit);
  }
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/messages-repo.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify existing call-sites still compile**

Run: `cd packages/daemon && bunx tsc --noEmit`
Fix any callers that pass without `source` (default = "tg") — should be already fine.

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/db/messages.ts packages/daemon/tests/messages-repo.test.ts
git commit -m "feat(daemon): MessagesRepo gains source/correlation, page() and findByCorrelation"
```

---

### Task 1.3: Create ToolEventsRepo

**Files:**
- Create: `packages/daemon/src/db/tool-events.ts`
- Test: `packages/daemon/tests/tool-events-repo.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/daemon/tests/tool-events-repo.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";

describe("ToolEventsRepo", () => {
  let db: Database;
  let repo: ToolEventsRepo;
  beforeEach(() => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    repo = new ToolEventsRepo(db);
  });

  it("inserts and pages tool events", () => {
    for (let i = 0; i < 4; i++) {
      repo.insert({
        workspaceId: "w1", agent: "main", toolName: "Read",
        argsSummary: `f${i}`, phase: "done", durationMs: 100 + i,
      });
    }
    const page = repo.page("w1", null, 3);
    expect(page.items.length).toBe(3);
    const all = repo.page("w1", page.next_cursor, 10);
    expect(all.items.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/tool-events-repo.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement ToolEventsRepo**

Write `packages/daemon/src/db/tool-events.ts`:

```typescript
import type { Database } from "bun:sqlite";
import type { Page } from "./messages";

export interface ToolEventInput {
  workspaceId: string;
  correlationId?: string;
  agent: string;
  parentAgent?: string;
  toolName: string;
  argsSummary?: string;
  phase: "start" | "progress" | "done" | "error";
  durationMs?: number;
  detail?: string;
}

export interface ToolEventRow {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  tool_name: string;
  args_summary: string | null;
  phase: "start" | "progress" | "done" | "error";
  duration_ms: number | null;
  detail: string | null;
  created_at: number;
}

export class ToolEventsRepo {
  constructor(private db: Database) {}

  insert(i: ToolEventInput): ToolEventRow {
    const r = this.db.run(
      `INSERT INTO tool_events (workspace_id, correlation_id, agent, parent_agent, tool_name, args_summary, phase, duration_ms, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.workspaceId, i.correlationId ?? null, i.agent, i.parentAgent ?? null,
        i.toolName, i.argsSummary ?? null, i.phase, i.durationMs ?? null,
        i.detail ?? null, Date.now(),
      ],
    );
    const row = this.db
      .query<ToolEventRow, [number]>("SELECT * FROM tool_events WHERE id = ?")
      .get(Number(r.lastInsertRowid));
    if (!row) throw new Error("insert failed");
    return row;
  }

  page(workspaceId: string, cursor: string | null, limit: number): Page<ToolEventRow> {
    const cap = Math.max(1, Math.min(limit, 200));
    const where = cursor
      ? "WHERE workspace_id = ? AND id < ?"
      : "WHERE workspace_id = ?";
    const args: (string | number)[] = cursor
      ? [workspaceId, Number(cursor)]
      : [workspaceId];
    const rows = this.db
      .query<ToolEventRow, never[]>(
        `SELECT * FROM tool_events ${where} ORDER BY id DESC LIMIT ${cap + 1}`,
      )
      .all(...args as never[]);
    const ordered = rows.slice(0, cap).reverse();
    const next = rows.length > cap ? String(rows[cap - 1]!.id) : null;
    return { items: ordered, next_cursor: next };
  }
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/tool-events-repo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/db/tool-events.ts packages/daemon/tests/tool-events-repo.test.ts
git commit -m "feat(daemon): ToolEventsRepo with insert + page"
```

---

### Task 1.4: Add shared chat types + protocol events

**Files:**
- Create: `packages/shared/src/chat.ts`
- Modify: `packages/shared/src/protocol.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/tests/chat.test.ts` (create — first test in shared)

- [ ] **Step 1: Add `valibot` dependency**

Run from repo root:
```bash
bun add -D --cwd packages/shared valibot
```

If `packages/shared` has no test runner setup yet, ensure `bun test` works at the package root (Bun built-in test).

- [ ] **Step 2: Write failing test for runtime validation**

Create `packages/shared/tests/chat.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { ChatWsEventSchema, type ChatMessage } from "../src/chat";
import * as v from "valibot";

describe("ChatWsEvent runtime validation", () => {
  it("accepts a valid message.appended event", () => {
    const ev = {
      type: "message.appended",
      workspace_id: "w1",
      kind: "message",
      message: {
        id: 1,
        workspace_id: "w1",
        direction: "outbound",
        text: "hi",
        agent: "main",
        ts: 1,
        source: "agent",
        correlation_id: null,
        attachments: [],
      } satisfies ChatMessage,
    };
    expect(() => v.parse(ChatWsEventSchema, ev)).not.toThrow();
  });

  it("rejects unknown discriminator", () => {
    expect(() =>
      v.parse(ChatWsEventSchema, { type: "wat" }),
    ).toThrow();
  });
});
```

- [ ] **Step 3: Run, expect FAIL**

Run: `cd packages/shared && bun test tests/chat.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Write the chat module**

Create `packages/shared/src/chat.ts`:

```typescript
import * as v from "valibot";

export const MessageSourceSchema = v.picklist(["tg", "miniapp", "agent"]);
export type MessageSource = v.InferOutput<typeof MessageSourceSchema>;

export const ChatAttachmentSchema = v.object({
  file_id: v.string(),
  mime: v.optional(v.string()),
  size: v.number(),
  name: v.optional(v.string()),
  thumb_url: v.optional(v.string()),
});
export type ChatAttachment = v.InferOutput<typeof ChatAttachmentSchema>;

export const ChatMessageSchema = v.object({
  id: v.number(),
  workspace_id: v.string(),
  direction: v.picklist(["inbound", "outbound"]),
  text: v.nullable(v.string()),
  agent: v.nullable(v.string()),
  ts: v.number(),
  source: MessageSourceSchema,
  correlation_id: v.nullable(v.string()),
  attachments: v.array(ChatAttachmentSchema),
  reply_to_id: v.optional(v.number()),
});
export type ChatMessage = v.InferOutput<typeof ChatMessageSchema>;

export const ToolEventSchema = v.object({
  id: v.number(),
  workspace_id: v.string(),
  correlation_id: v.nullable(v.string()),
  agent: v.string(),
  parent_agent: v.nullable(v.string()),
  tool_name: v.string(),
  args_summary: v.nullable(v.string()),
  phase: v.picklist(["start", "progress", "done", "error"]),
  duration_ms: v.nullable(v.number()),
  detail: v.nullable(v.string()),
  ts: v.number(),
});
export type ToolEvent = v.InferOutput<typeof ToolEventSchema>;

export const ApprovalPromptSchema = v.object({
  id: v.string(),
  workspace_id: v.nullable(v.string()),
  tool_name: v.string(),
  params_preview: v.string(),
  version: v.number(),
  created_at: v.number(),
});
export type ApprovalPrompt = v.InferOutput<typeof ApprovalPromptSchema>;

export const ChatPageSchema = v.object({
  messages: v.array(ChatMessageSchema),
  tool_events: v.array(ToolEventSchema),
  next_cursor: v.nullable(v.string()),
});
export type ChatPage = v.InferOutput<typeof ChatPageSchema>;

export const ChatWsEventSchema = v.variant("type", [
  v.object({
    type: v.literal("message.appended"),
    workspace_id: v.string(),
    kind: v.literal("message"),
    message: ChatMessageSchema,
  }),
  v.object({
    type: v.literal("message.appended"),
    workspace_id: v.string(),
    kind: v.literal("tool"),
    tool_event: ToolEventSchema,
  }),
  v.object({
    type: v.literal("message.updated"),
    workspace_id: v.string(),
    message: ChatMessageSchema,
  }),
  v.object({
    type: v.literal("approval.pending"),
    workspace_id: v.nullable(v.string()),
    approval: ApprovalPromptSchema,
  }),
  v.object({
    type: v.literal("approval.resolved"),
    workspace_id: v.nullable(v.string()),
    id: v.string(),
    decision: v.picklist(["allow", "deny", "timeout"]),
    via: v.picklist(["telegram", "miniapp", "allowlist", "yolo", "timeout"]),
  }),
]);
export type ChatWsEvent = v.InferOutput<typeof ChatWsEventSchema>;
```

- [ ] **Step 5: Extend protocol.ts to include chat events in DaemonToMiniMsg**

Modify `packages/shared/src/protocol.ts` — find `DaemonToMiniMsg` and replace with:

```typescript
import type { ChatWsEvent } from "./chat";

// (keep existing imports and other types)

// WS messages daemon → miniapp
export type DaemonToMiniMsg =
  | { type: "status_event"; workspace_id: string; event: StatusEventRecord }
  | { type: "workspace_update"; workspace: WorkspaceSummary }
  | { type: "tunnel_url_changed"; url: string }
  | ChatWsEvent;
```

- [ ] **Step 6: Re-export chat from index.ts**

Modify `packages/shared/src/index.ts` to add:

```typescript
export * from "./chat";
```

- [ ] **Step 7: Run tests, expect PASS**

Run from repo root: `bun test packages/shared`
Expected: PASS.

- [ ] **Step 8: Typecheck dependents still compile**

Run: `bunx tsc --noEmit -p packages/daemon && bunx tsc --noEmit -p packages/miniapp`
Expected: clean.

- [ ] **Step 9: Commit**

```bash
git add packages/shared packages/daemon packages/miniapp
git commit -m "feat(shared): chat types + ChatWsEvent (valibot runtime schemas)"
```

---

## SLICE 2 — Daemon endpoints + WS broadcast

### Task 2.1: Add WS broadcasters for chat / approval events

**Files:**
- Modify: `packages/daemon/src/ws/hub.ts`
- Test: `packages/daemon/tests/ws-hub.test.ts`

- [ ] **Step 1: Write failing test**

Append to `packages/daemon/tests/ws-hub.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { WsHub } from "../src/ws/hub";
import type { ChatMessage } from "@mcp-tg/shared";

describe("WsHub.broadcastChatEvent", () => {
  it("delivers message.appended to subscribers of workspace only", () => {
    const hub = new WsHub();
    const got: unknown[] = [];
    const other: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    hub.addMiniappSubscriber("w2", (m) => other.push(m));
    const msg: ChatMessage = {
      id: 1, workspace_id: "w1", direction: "outbound",
      text: "hi", agent: "main", ts: 1, source: "agent",
      correlation_id: null, attachments: [],
    };
    hub.broadcastChatEvent("w1", {
      type: "message.appended", workspace_id: "w1", kind: "message", message: msg,
    });
    expect(got.length).toBe(1);
    expect(other.length).toBe(0);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/ws-hub.test.ts`
Expected: FAIL — `broadcastChatEvent` missing.

- [ ] **Step 3: Add broadcasters to hub**

In `packages/daemon/src/ws/hub.ts`, add to the imports:

```typescript
import type {
  // existing imports...
  ChatWsEvent,
} from "@mcp-tg/shared";
```

Add methods inside the `WsHub` class:

```typescript
broadcastChatEvent(workspaceId: string, event: ChatWsEvent): void {
  const subs = this.mini.get(workspaceId);
  if (!subs) return;
  for (const s of subs) s(event as DaemonToMiniMsg);
}

broadcastApproval(workspaceId: string | null, event: ChatWsEvent): void {
  if (workspaceId) {
    this.broadcastChatEvent(workspaceId, event);
    return;
  }
  for (const set of this.mini.values()) for (const s of set) s(event as DaemonToMiniMsg);
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/ws-hub.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/ws/hub.ts packages/daemon/tests/ws-hub.test.ts
git commit -m "feat(daemon): WsHub gains broadcastChatEvent and broadcastApproval"
```

---

### Task 2.2: Uploads — file storage helper

**Files:**
- Create: `packages/daemon/src/uploads.ts`
- Test: `packages/daemon/tests/uploads.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/daemon/tests/uploads.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMigrations } from "../src/db/migrations";
import { UploadsService } from "../src/uploads";

describe("UploadsService", () => {
  let dir: string;
  let db: Database;
  let svc: UploadsService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "up-"));
    db = new Database(":memory:");
    runMigrations(db);
    svc = new UploadsService({ db, dir, maxBytes: 1024 });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("stores a small file and reads it back", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "x.bin", { type: "application/octet-stream" });
    const meta = await svc.store(file, { origin: "miniapp" });
    expect(meta.size).toBe(3);
    const path = svc.pathOf(meta.file_id);
    expect(path).toBeTruthy();
    expect(statSync(path!).size).toBe(3);
  });

  it("rejects oversize files", async () => {
    const file = new File([new Uint8Array(2048)], "big.bin");
    await expect(svc.store(file, { origin: "miniapp" })).rejects.toThrow(/too large/i);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/uploads.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement UploadsService**

Write `packages/daemon/src/uploads.ts`:

```typescript
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "bun:sqlite";

export interface UploadMeta {
  file_id: string;
  mime: string | null;
  size: number;
  name: string | null;
}

export interface UploadsDeps {
  db: Database;
  dir: string;
  maxBytes: number;
}

export interface StoreOpts {
  origin: "tg" | "miniapp" | "agent";
  workspaceId?: string;
}

export class UploadsService {
  constructor(private deps: UploadsDeps) {}

  async store(file: File, opts: StoreOpts): Promise<UploadMeta> {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.byteLength > this.deps.maxBytes) {
      throw new Error(`file too large: ${buf.byteLength} > ${this.deps.maxBytes}`);
    }
    const id = randomUUID();
    const subdir = join(this.deps.dir, id.slice(0, 2));
    await mkdir(subdir, { recursive: true });
    const path = join(subdir, id);
    await writeFile(path, buf);
    this.deps.db.run(
      `INSERT INTO uploads (file_id, path, mime, size, name, origin, workspace_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, path, file.type || null, buf.byteLength, file.name || null,
        opts.origin, opts.workspaceId ?? null, Date.now(),
      ],
    );
    return { file_id: id, mime: file.type || null, size: buf.byteLength, name: file.name || null };
  }

  pathOf(fileId: string): string | null {
    const r = this.deps.db
      .query<{ path: string }, [string]>("SELECT path FROM uploads WHERE file_id = ?")
      .get(fileId);
    return r?.path ?? null;
  }

  meta(fileId: string): UploadMeta | null {
    const r = this.deps.db
      .query<{ file_id: string; mime: string | null; size: number; name: string | null }, [string]>(
        "SELECT file_id, mime, size, name FROM uploads WHERE file_id = ?",
      )
      .get(fileId);
    return r ?? null;
  }
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/uploads.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/uploads.ts packages/daemon/tests/uploads.test.ts
git commit -m "feat(daemon): UploadsService with size cap + sharded storage"
```

---

### Task 2.3: Chat dispatcher — single source of truth for inbound from any source

**Files:**
- Create: `packages/daemon/src/chat/dispatcher.ts`
- Test: `packages/daemon/tests/chat-dispatcher.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/daemon/tests/chat-dispatcher.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { MessagesRepo } from "../src/db/messages";
import { WorkspacesRepo } from "../src/db/workspaces";
import { WsHub } from "../src/ws/hub";
import { ChatDispatcher } from "../src/chat/dispatcher";

describe("ChatDispatcher", () => {
  let db: Database;
  let messages: MessagesRepo;
  let hub: WsHub;
  let disp: ChatDispatcher;
  beforeEach(() => {
    db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    messages = new MessagesRepo(db);
    hub = new WsHub();
    disp = new ChatDispatcher({ messages, hub });
  });

  it("inbound from miniapp inserts row + broadcasts", () => {
    const got: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    const r = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp",
      correlationId: "abc",
    });
    expect(r.id).toBeGreaterThan(0);
    expect(got.length).toBe(1);
  });

  it("idempotent on duplicate correlation_id", () => {
    const a = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp", correlationId: "x",
    });
    const b = disp.recordInbound({
      workspaceId: "w1", chatId: "c1", text: "hi", source: "miniapp", correlationId: "x",
    });
    expect(b.id).toBe(a.id);
  });

  it("recordOutbound broadcasts message.appended outbound", () => {
    const got: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => got.push(m));
    disp.recordOutbound({
      workspaceId: "w1", chatId: "c1", tgMessageId: 42, text: "ok", agent: "main",
    });
    expect(got.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/chat-dispatcher.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement dispatcher**

Write `packages/daemon/src/chat/dispatcher.ts`:

```typescript
import type { ChatMessage } from "@mcp-tg/shared";
import type { MessageRow, MessagesRepo, MessageSource } from "../db/messages";
import type { WsHub } from "../ws/hub";

export interface InboundArgs {
  workspaceId: string;
  chatId: string;
  text?: string;
  filesJson?: string;
  tgMessageId?: number;
  source: MessageSource;
  correlationId?: string;
  replyToTgId?: number;
}

export interface OutboundArgs {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  correlationId?: string;
  replyToTgId?: number;
}

export interface ChatDispatcherDeps {
  messages: MessagesRepo;
  hub: WsHub;
}

export class ChatDispatcher {
  constructor(private deps: ChatDispatcherDeps) {}

  recordInbound(a: InboundArgs): MessageRow {
    if (a.correlationId) {
      const existing = this.deps.messages.findByCorrelation(a.correlationId);
      if (existing) return existing;
    }
    const id = this.deps.messages.insertInbound({
      workspaceId: a.workspaceId, chatId: a.chatId, tgMessageId: a.tgMessageId ?? 0,
      userText: a.text, filesJson: a.filesJson, source: a.source,
      correlationId: a.correlationId, replyToTgId: a.replyToTgId,
    });
    const row = this.deps.messages.byId(id);
    if (!row) throw new Error("insert failed");
    this.deps.hub.broadcastChatEvent(a.workspaceId, {
      type: "message.appended", workspace_id: a.workspaceId, kind: "message",
      message: rowToMessage(row),
    });
    return row;
  }

  recordOutbound(a: OutboundArgs): MessageRow {
    if (a.correlationId) {
      const existing = this.deps.messages.findByCorrelation(a.correlationId);
      if (existing) return existing;
    }
    const id = this.deps.messages.insertOutbound({
      workspaceId: a.workspaceId, chatId: a.chatId, tgMessageId: a.tgMessageId,
      text: a.text, filesJson: a.filesJson, agent: a.agent,
      correlationId: a.correlationId, replyToTgId: a.replyToTgId,
    });
    const row = this.deps.messages.byId(id);
    if (!row) throw new Error("insert failed");
    this.deps.hub.broadcastChatEvent(a.workspaceId, {
      type: "message.appended", workspace_id: a.workspaceId, kind: "message",
      message: rowToMessage(row),
    });
    return row;
  }
}

export function rowToMessage(r: MessageRow): ChatMessage {
  return {
    id: r.id,
    workspace_id: r.workspace_id,
    direction: r.direction,
    text: r.text,
    agent: r.agent,
    ts: r.created_at,
    source: r.source,
    correlation_id: r.correlation_id,
    attachments: r.files_json ? safeParseAttachments(r.files_json) : [],
    reply_to_id: undefined,
  };
}

function safeParseAttachments(json: string): ChatMessage["attachments"] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ChatMessage["attachments"]) : [];
  } catch {
    return [];
  }
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/chat-dispatcher.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/chat/dispatcher.ts packages/daemon/tests/chat-dispatcher.test.ts
git commit -m "feat(daemon): ChatDispatcher centralizes inbound/outbound recording + broadcast"
```

---

### Task 2.4: HTTP route — GET messages (paged history)

**Files:**
- Create: `packages/daemon/src/http/routes-chat.ts`
- Modify: `packages/daemon/src/http/server.ts`
- Test: `packages/daemon/tests/http-chat-messages.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/daemon/tests/http-chat-messages.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/http-chat-messages.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement chatRoutes (initial GET only)**

Write `packages/daemon/src/http/routes-chat.ts`:

```typescript
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import type { MessagesRepo } from "../db/messages";
import type { ToolEventsRepo, ToolEventRow } from "../db/tool-events";
import { WorkspacesRepo } from "../db/workspaces";
import { jwtAuth } from "./middleware";
import { rowToMessage } from "../chat/dispatcher";
import type { ChatDispatcher } from "../chat/dispatcher";
import type { ToolEvent } from "@mcp-tg/shared";

export interface ChatRoutesDeps {
  db: Database;
  jwt: JwtService;
  messages: MessagesRepo;
  toolEvents: ToolEventsRepo;
  dispatcher?: ChatDispatcher;
}

function toolRowToEvent(r: ToolEventRow): ToolEvent {
  return {
    id: r.id,
    workspace_id: r.workspace_id,
    correlation_id: r.correlation_id,
    agent: r.agent,
    parent_agent: r.parent_agent,
    tool_name: r.tool_name,
    args_summary: r.args_summary,
    phase: r.phase,
    duration_ms: r.duration_ms,
    detail: r.detail,
    ts: r.created_at,
  };
}

export function chatRoutes(deps: ChatRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));
  const ws = new WorkspacesRepo(deps.db);

  r.get("/workspaces/:id/messages", (c) => {
    const id = c.req.param("id");
    if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
    const cursor = c.req.query("cursor") ?? null;
    const limit = Number(c.req.query("limit") ?? "50");
    const msgPage = deps.messages.page(id, cursor, limit);
    const tePage = deps.toolEvents.page(id, cursor, limit);
    return c.json({
      messages: msgPage.items.map(rowToMessage),
      tool_events: tePage.items.map(toolRowToEvent),
      next_cursor: msgPage.next_cursor ?? tePage.next_cursor,
    });
  });

  return r;
}
```

- [ ] **Step 4: Wire route in server.ts**

In `packages/daemon/src/http/server.ts`:

a. Add import:
```typescript
import { chatRoutes } from "./routes-chat";
import { MessagesRepo } from "../db/messages";
import { ToolEventsRepo } from "../db/tool-events";
import type { ChatDispatcher } from "../chat/dispatcher";
```

b. Add to `HttpAppDeps`:
```typescript
dispatcher: ChatDispatcher;
```

c. Inside `buildHttpApp`, before `app.get("/health", …)`:
```typescript
app.route("/api", chatRoutes({
  db: deps.db,
  jwt: deps.jwt,
  messages: new MessagesRepo(deps.db),
  toolEvents: new ToolEventsRepo(deps.db),
  dispatcher: deps.dispatcher,
}));
```

- [ ] **Step 5: Wire dispatcher in index.ts**

In `packages/daemon/src/index.ts` after `messages` instantiation, add:

```typescript
import { ChatDispatcher } from "./chat/dispatcher";
const chatDispatcher = new ChatDispatcher({ messages, hub });
```

Pass it into `buildHttpApp({ ..., dispatcher: chatDispatcher })`.

- [ ] **Step 6: Run test, expect PASS**

Run: `cd packages/daemon && bun test tests/http-chat-messages.test.ts && bunx tsc --noEmit`
Expected: PASS + clean typecheck.

- [ ] **Step 7: Commit**

```bash
git add packages/daemon/src/http/routes-chat.ts packages/daemon/src/http/server.ts packages/daemon/src/index.ts packages/daemon/tests/http-chat-messages.test.ts
git commit -m "feat(daemon): GET /api/workspaces/:id/messages with cursor pagination"
```

---

### Task 2.5: HTTP route — POST send (inbound from miniapp)

**Files:**
- Modify: `packages/daemon/src/http/routes-chat.ts`
- Modify: `packages/daemon/src/bot/router.ts` — expose `dispatchToWorkspace`
- Test: `packages/daemon/tests/http-chat-send.test.ts`

- [ ] **Step 1: Add a thin dispatch helper to InboundRouter**

In `packages/daemon/src/bot/router.ts`, add a method to the class:

```typescript
async dispatch(workspaceId: string, msg: InboundMessage): Promise<boolean> {
  if (!this.deps.ws.getById(workspaceId)) return false;
  return this.deps.hub.sendInboundToMcp(workspaceId, msg);
}
```

- [ ] **Step 2: Write failing test**

Create `packages/daemon/tests/http-chat-send.test.ts`:

```typescript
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
```

- [ ] **Step 3: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/http-chat-send.test.ts`
Expected: FAIL — `sendToWorkspace` dep not in chatRoutes signature, route missing.

- [ ] **Step 4: Extend chatRoutes**

Edit `packages/daemon/src/http/routes-chat.ts`:

a. Extend `ChatRoutesDeps`:
```typescript
import type { InboundMessage, ChatAttachment } from "@mcp-tg/shared";

export interface ChatRoutesDeps {
  db: Database;
  jwt: JwtService;
  messages: MessagesRepo;
  toolEvents: ToolEventsRepo;
  dispatcher: ChatDispatcher;
  sendToWorkspace: (workspaceId: string, payload: InboundMessage) => Promise<boolean>;
}
```

b. Add inside `chatRoutes`:

```typescript
r.post("/workspaces/:id/send", async (c) => {
  const id = c.req.param("id");
  if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
  const body = (await c.req.json().catch(() => null)) as
    | { text?: string; attachments?: ChatAttachment[]; correlation_id?: string; chat_id?: string }
    | null;
  if (!body || (!body.text && !(body.attachments?.length))) {
    return c.json({ error: "text or attachments required" }, 400);
  }
  const filesJson = body.attachments?.length
    ? JSON.stringify(body.attachments)
    : undefined;
  const row = deps.dispatcher.recordInbound({
    workspaceId: id,
    chatId: body.chat_id ?? "miniapp",
    text: body.text,
    filesJson,
    source: "miniapp",
    correlationId: body.correlation_id,
  });
  await deps.sendToWorkspace(id, {
    chat_id: row.chat_id,
    message_id: row.id,
    user_id: 0,
    text: row.text ?? undefined,
    ts: row.created_at,
  });
  return c.json({ id: row.id, ts: row.created_at });
});
```

- [ ] **Step 5: Wire `sendToWorkspace` in server.ts and index.ts**

In `packages/daemon/src/http/server.ts` `HttpAppDeps`:
```typescript
sendToWorkspace: (workspaceId: string, payload: import("@mcp-tg/shared").InboundMessage) => Promise<boolean>;
```
Pass `deps.sendToWorkspace` into `chatRoutes({...})`.

In `packages/daemon/src/index.ts`:
```typescript
sendToWorkspace: (id, payload) => router.dispatch(id, payload),
```

- [ ] **Step 6: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/http-chat-send.test.ts && bunx tsc --noEmit`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/daemon/src/http/routes-chat.ts packages/daemon/src/http/server.ts packages/daemon/src/index.ts packages/daemon/src/bot/router.ts packages/daemon/tests/http-chat-send.test.ts
git commit -m "feat(daemon): POST /api/workspaces/:id/send (inbound from miniapp + idempotent)"
```

---

### Task 2.6: HTTP routes — uploads + files

**Files:**
- Create: `packages/daemon/src/http/routes-uploads.ts`
- Create: `packages/daemon/src/http/routes-files.ts`
- Modify: `packages/daemon/src/http/server.ts`
- Modify: `packages/daemon/src/index.ts`
- Test: `packages/daemon/tests/http-uploads.test.ts`

- [ ] **Step 1: Write failing integration test**

Create `packages/daemon/tests/http-uploads.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMigrations } from "../src/db/migrations";
import { JwtService } from "../src/auth/jwt";
import { UploadsService } from "../src/uploads";
import { uploadsRoutes } from "../src/http/routes-uploads";
import { filesRoutes } from "../src/http/routes-files";

describe("uploads + files", () => {
  let db: Database, dir: string, app: Hono, token: string;
  beforeEach(async () => {
    db = new Database(":memory:");
    runMigrations(db);
    dir = mkdtempSync(join(tmpdir(), "ut-"));
    const jwt = new JwtService("s");
    token = await jwt.sign({ user_id: 1, role: "user" });
    const svc = new UploadsService({ db, dir, maxBytes: 1024 });
    app = new Hono()
      .route("/api", uploadsRoutes({ jwt, svc }))
      .route("/api", filesRoutes({ jwt, svc }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("upload then download round-trip", async () => {
    const fd = new FormData();
    fd.set("file", new File([new Uint8Array([7, 7, 7])], "z.bin"));
    const up = await app.fetch(new Request("http://t/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: fd,
    }));
    expect(up.status).toBe(200);
    const meta = await up.json();
    expect(meta.size).toBe(3);

    const dl = await app.fetch(new Request(`http://t/api/files/${meta.file_id}`, {
      headers: { authorization: `Bearer ${token}` },
    }));
    expect(dl.status).toBe(200);
    const buf = new Uint8Array(await dl.arrayBuffer());
    expect(Array.from(buf)).toEqual([7, 7, 7]);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/http-uploads.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement uploads route**

Write `packages/daemon/src/http/routes-uploads.ts`:

```typescript
import { Hono } from "hono";
import type { JwtService } from "../auth/jwt";
import type { UploadsService } from "../uploads";
import { jwtAuth } from "./middleware";

export interface UploadsRoutesDeps {
  jwt: JwtService;
  svc: UploadsService;
}

export function uploadsRoutes(deps: UploadsRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.post("/uploads", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return c.json({ error: "file required" }, 400);
    try {
      const meta = await deps.svc.store(file, { origin: "miniapp" });
      return c.json(meta);
    } catch (e) {
      return c.json({ error: String(e) }, 413);
    }
  });

  return r;
}
```

- [ ] **Step 4: Implement files route**

Write `packages/daemon/src/http/routes-files.ts`:

```typescript
import { Hono } from "hono";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import type { JwtService } from "../auth/jwt";
import type { UploadsService } from "../uploads";
import { jwtAuth } from "./middleware";

export interface FilesRoutesDeps {
  jwt: JwtService;
  svc: UploadsService;
}

export function filesRoutes(deps: FilesRoutesDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.get("/files/:id", async (c) => {
    const id = c.req.param("id");
    const meta = deps.svc.meta(id);
    const path = deps.svc.pathOf(id);
    if (!meta || !path) return c.json({ error: "not found" }, 404);
    const s = await stat(path);
    const stream = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      headers: {
        "content-type": meta.mime ?? "application/octet-stream",
        "content-length": String(s.size),
        ...(meta.name ? { "content-disposition": `inline; filename="${meta.name}"` } : {}),
      },
    });
  });

  return r;
}
```

- [ ] **Step 5: Wire in server.ts + index.ts**

In `packages/daemon/src/http/server.ts`:
```typescript
import { uploadsRoutes } from "./routes-uploads";
import { filesRoutes } from "./routes-files";
import type { UploadsService } from "../uploads";
```
Add `uploads: UploadsService` to `HttpAppDeps`. Inside `buildHttpApp`:
```typescript
app.route("/api", uploadsRoutes({ jwt: deps.jwt, svc: deps.uploads }));
app.route("/api", filesRoutes({ jwt: deps.jwt, svc: deps.uploads }));
```

In `packages/daemon/src/index.ts`:
```typescript
import { UploadsService } from "./uploads";
const uploads = new UploadsService({
  db,
  dir: `${env.dataDir}/uploads`,
  maxBytes: 50 * 1024 * 1024,
});
```
Pass `uploads` into `buildHttpApp`.

- [ ] **Step 6: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/http-uploads.test.ts && bunx tsc --noEmit`

- [ ] **Step 7: Commit**

```bash
git add packages/daemon
git commit -m "feat(daemon): POST /api/uploads + GET /api/files/:id"
```

---

### Task 2.7: Hook outbound replies into ChatDispatcher

**Files:**
- Modify: `packages/daemon/src/bot/bot.ts`
- Modify: `packages/daemon/src/index.ts`
- Test: extend `packages/daemon/tests/chat-dispatcher.test.ts` or new e2e

- [ ] **Step 1: Look at current `bot.reply`**

Run: `grep -n "async reply\|insertOutbound\|MessagesRepo" packages/daemon/src/bot/bot.ts`

It currently writes outbound to `MessagesRepo` directly. Replace direct insert with `dispatcher.recordOutbound` so the broadcast happens automatically.

- [ ] **Step 2: Add `dispatcher` field to `TgBot`**

In `packages/daemon/src/bot/bot.ts`, add to constructor deps and store:
```typescript
import type { ChatDispatcher } from "../chat/dispatcher";
// in opts:
dispatcher: ChatDispatcher;
```

Replace direct `messages.insertOutbound(...)` calls inside `reply()` with:
```typescript
this.dispatcher.recordOutbound({
  workspaceId: defaultWorkspaceId,
  chatId,
  tgMessageId: msg.message_id,
  text,
  agent: req.agent ?? "main",
});
```

(Use the same fields as the existing insert. Keep the existing `messages` reference if other call-sites still use it.)

- [ ] **Step 3: Wire it in `index.ts`**

In `packages/daemon/src/index.ts`, change:
```typescript
const bot = new TgBot({ botToken: env.botToken, router, messages });
```
to:
```typescript
const bot = new TgBot({ botToken: env.botToken, router, messages, dispatcher: chatDispatcher });
```

- [ ] **Step 4: Verify with end-to-end style smoke**

Run: `cd packages/daemon && bunx tsc --noEmit && bun test`
All existing tests must pass; if any fail because they instantiate TgBot, supply the new dispatcher arg in those tests.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon/src/bot/bot.ts packages/daemon/src/index.ts
git commit -m "refactor(daemon): TgBot.reply records via ChatDispatcher (auto broadcast)"
```

---

### Task 2.8: Status events — also persist as ToolEvent for chat hindsight

**Files:**
- Modify: `packages/daemon/src/ws/routes.ts`
- Test: extend `packages/daemon/tests/ws-events.test.ts` (create if absent)

- [ ] **Step 1: Decision**

Status events that map to tool calls (start/done/error with `tool_name` in payload) get also written into `tool_events` so the chat feed can show them in history. We piggyback on the existing `status` MCP message — no protocol change.

- [ ] **Step 2: Write failing test**

Create `packages/daemon/tests/ws-events.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { ToolEventsRepo } from "../src/db/tool-events";
import { WorkspacesRepo } from "../src/db/workspaces";
import { recordStatusAsToolEvent } from "../src/ws/routes";

describe("status → tool_event recording", () => {
  it("writes a tool_event when status payload has tool_name tag", () => {
    const db = new Database(":memory:");
    runMigrations(db);
    new WorkspacesRepo(db).upsertOnConnect({
      id: "w1", name: "w1", projectPath: "/tmp/w1", sessionToken: "t",
    });
    const repo = new ToolEventsRepo(db);
    recordStatusAsToolEvent(repo, "w1", {
      agent: "main",
      phase: "done",
      title: "Read bot.ts",
      tags: ["tool:Read"],
    });
    const page = repo.page("w1", null, 10);
    expect(page.items.length).toBe(1);
    expect(page.items[0]?.tool_name).toBe("Read");
  });
});
```

- [ ] **Step 3: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/ws-events.test.ts`
Expected: FAIL — function not exported.

- [ ] **Step 4: Implement and call from message handler**

In `packages/daemon/src/ws/routes.ts`, add export:

```typescript
import type { StatusEventInput } from "@mcp-tg/shared";
import type { ToolEventsRepo } from "../db/tool-events";

export function recordStatusAsToolEvent(
  repo: ToolEventsRepo,
  workspaceId: string,
  payload: StatusEventInput,
): void {
  const toolTag = payload.tags?.find((t) => t.startsWith("tool:"));
  if (!toolTag) return;
  const toolName = toolTag.slice(5);
  if (!toolName) return;
  if (payload.phase !== "start" && payload.phase !== "done" && payload.phase !== "error" && payload.phase !== "progress") return;
  repo.insert({
    workspaceId,
    correlationId: payload.correlation_id,
    agent: payload.agent,
    parentAgent: payload.parent_agent,
    toolName,
    argsSummary: payload.title,
    phase: payload.phase,
    detail: payload.detail,
  });
}
```

Then in the WS message handler (`message(socket, data)`), after the existing `st.insert(ctx.workspaceId, msg.payload)` for `msg.type === "status"`, also pass the WsHub broadcast and call:

```typescript
const teRepo = new ToolEventsRepo(deps.db); // OR pass through deps for performance
recordStatusAsToolEvent(teRepo, ctx.workspaceId, msg.payload);
```

(Better: thread `toolEvents: ToolEventsRepo` through `WsDeps` and reuse a singleton.)

- [ ] **Step 5: Run, expect PASS**

Run: `cd packages/daemon && bun test tests/ws-events.test.ts && bunx tsc --noEmit`

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/ws/routes.ts packages/daemon/tests/ws-events.test.ts
git commit -m "feat(daemon): persist tool-tagged status events into tool_events for chat history"
```

---

## SLICE 3 — Approval pipeline integration

### Task 3.1: Approvals — broadcast pending/resolved to MiniApp

**Files:**
- Modify: `packages/daemon/src/approvals.ts`
- Test: `packages/daemon/tests/approvals-broadcast.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/daemon/tests/approvals-broadcast.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { WsHub } from "../src/ws/hub";

describe("WsHub.broadcastApproval", () => {
  it("broadcasts to all subscribers when workspace null", () => {
    const hub = new WsHub();
    const a: unknown[] = [], b: unknown[] = [];
    hub.addMiniappSubscriber("w1", (m) => a.push(m));
    hub.addMiniappSubscriber("w2", (m) => b.push(m));
    hub.broadcastApproval(null, {
      type: "approval.pending",
      workspace_id: null,
      approval: { id: "x", workspace_id: null, tool_name: "Bash", params_preview: "ls", version: 1, created_at: 1 },
    });
    expect(a.length).toBe(1);
    expect(b.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run, expect PASS** (already implemented in 2.1; verifying nothing regressed)

Run: `cd packages/daemon && bun test tests/approvals-broadcast.test.ts`

- [ ] **Step 3: Wire WsHub into ApprovalsService**

Edit `packages/daemon/src/approvals.ts`:

a. Add to `ApprovalsDeps`:
```typescript
hub: WsHub;
```

b. Import:
```typescript
import type { WsHub } from "./ws/hub";
import type { ApprovalPrompt } from "@mcp-tg/shared";
```

c. After `this.deps.approvals.create({...})` in `request()`, before sending to TG:
```typescript
const promptVersion = 1;
const promptCreatedAt = Date.now();
this.deps.hub.broadcastApproval(null, {
  type: "approval.pending",
  workspace_id: null,
  approval: {
    id,
    workspace_id: null,
    tool_name: req.tool_name,
    params_preview: inputStr.slice(0, COMPACT_PREVIEW_LEN),
    version: promptVersion,
    created_at: promptCreatedAt,
  } satisfies ApprovalPrompt,
});
```

d. After `this.deps.approvals.resolve(id, decision)` (or right before returning) inside the resolved branch — **and** in the timeout branch — broadcast resolved:
```typescript
this.deps.hub.broadcastApproval(null, {
  type: "approval.resolved",
  workspace_id: null,
  id,
  decision: decision === "timeout" ? "timeout" : decision,
  via: decision === "timeout" ? "timeout" : "telegram",
});
```

(Reuse same broadcast in `handleCallback` after resolve.)

- [ ] **Step 4: Update index.ts wiring**

In `packages/daemon/src/index.ts` change `new ApprovalsService({...})` to include `hub`:
```typescript
const approvals = new ApprovalsService({ ..., hub });
```

- [ ] **Step 5: Run all tests + typecheck**

Run: `cd packages/daemon && bun test && bunx tsc --noEmit`

- [ ] **Step 6: Commit**

```bash
git add packages/daemon/src/approvals.ts packages/daemon/src/index.ts packages/daemon/tests/approvals-broadcast.test.ts
git commit -m "feat(daemon): broadcast approval.pending/resolved over WS to MiniApp"
```

---

### Task 3.2: HTTP — JWT-auth approvals decide + list pending

**Files:**
- Modify: `packages/daemon/src/http/routes-approvals.ts` (add JWT-auth subset) — OR create `routes-approvals-mini.ts` to keep admin-token routes separate
- Test: `packages/daemon/tests/http-approvals-mini.test.ts`

- [ ] **Step 1: Decision**

Keep admin-token routes under `/approval` as today (used by Claude PreToolUse hook). Add a **separate JWT-protected sub-router** mounted at `/api/approvals` for the MiniApp.

- [ ] **Step 2: Add decide method to ApprovalsService**

In `packages/daemon/src/approvals.ts` add:

```typescript
decideExternal(id: string, decision: "allow" | "deny"): boolean {
  const pend = this.pending.get(id);
  if (!pend) return false;
  clearTimeout(pend.timer);
  this.pending.delete(id);
  this.deps.approvals.resolve(id, decision);
  pend.resolve(decision);
  this.deps.hub.broadcastApproval(null, {
    type: "approval.resolved",
    workspace_id: null,
    id,
    decision,
    via: "miniapp",
  });
  return true;
}

listPending(): { id: string; tool_name: string }[] {
  return Array.from(this.pending.keys()).map((id) => {
    const row = this.deps.approvals.get(id);
    return { id, tool_name: row?.tool_name ?? "?" };
  });
}
```

- [ ] **Step 3: Write failing test**

Create `packages/daemon/tests/http-approvals-mini.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { JwtService } from "../src/auth/jwt";
import { miniApprovalsRoutes } from "../src/http/routes-approvals-mini";

describe("/api/approvals (jwt)", () => {
  it("decide returns 404 when nothing pending", async () => {
    const jwt = new JwtService("s");
    const token = await jwt.sign({ user_id: 1, role: "user" });
    const app = new Hono().route("/api", miniApprovalsRoutes({
      jwt,
      decide: () => false,
      listPending: () => [],
    }));
    const r = await app.fetch(new Request("http://t/api/approvals/x/decide", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow" }),
    }));
    expect(r.status).toBe(404);
  });

  it("decide returns 200 when service reports success", async () => {
    const jwt = new JwtService("s");
    const token = await jwt.sign({ user_id: 1, role: "user" });
    const app = new Hono().route("/api", miniApprovalsRoutes({
      jwt,
      decide: () => true,
      listPending: () => [{ id: "x", tool_name: "Bash" }],
    }));
    const r = await app.fetch(new Request("http://t/api/approvals/x/decide", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ decision: "deny" }),
    }));
    expect(r.status).toBe(200);
  });
});
```

- [ ] **Step 4: Run, expect FAIL**

Run: `cd packages/daemon && bun test tests/http-approvals-mini.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 5: Implement miniApprovalsRoutes**

Write `packages/daemon/src/http/routes-approvals-mini.ts`:

```typescript
import { Hono } from "hono";
import type { JwtService } from "../auth/jwt";
import { jwtAuth } from "./middleware";

export interface MiniApprovalsDeps {
  jwt: JwtService;
  decide: (id: string, decision: "allow" | "deny") => boolean;
  listPending: () => { id: string; tool_name: string }[];
}

export function miniApprovalsRoutes(deps: MiniApprovalsDeps): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(deps.jwt));

  r.get("/approvals", (c) => c.json({ items: deps.listPending() }));

  r.post("/approvals/:id/decide", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as { decision?: "allow" | "deny" } | null;
    if (body?.decision !== "allow" && body?.decision !== "deny") {
      return c.json({ error: "decision must be allow|deny" }, 400);
    }
    const ok = deps.decide(id, body.decision);
    if (!ok) return c.json({ error: "not pending" }, 404);
    return c.json({ ok: true });
  });

  return r;
}
```

- [ ] **Step 6: Wire in server.ts + index.ts**

In `packages/daemon/src/http/server.ts`:
```typescript
import { miniApprovalsRoutes } from "./routes-approvals-mini";
```
Add to `HttpAppDeps`:
```typescript
miniApprovals?: import("./routes-approvals-mini").MiniApprovalsDeps;
```
Inside `buildHttpApp`, after admin approvals block:
```typescript
if (deps.miniApprovals) app.route("/api", miniApprovalsRoutes(deps.miniApprovals));
```

In `packages/daemon/src/index.ts`:
```typescript
miniApprovals: {
  jwt,
  decide: (id, dec) => approvals.decideExternal(id, dec),
  listPending: () => approvals.listPending(),
},
```

- [ ] **Step 7: Run all tests + typecheck**

Run: `cd packages/daemon && bun test && bunx tsc --noEmit`

- [ ] **Step 8: Commit**

```bash
git add packages/daemon
git commit -m "feat(daemon): /api/approvals JWT routes (decide + list pending) for MiniApp"
```

---

## SLICE 4 — Frontend chat shell

### Task 4.1: Add frontend deps + folder skeleton

**Files:**
- Modify: `packages/miniapp/package.json`
- Create: `packages/miniapp/src/chat/lib/agentColor.ts`
- Create: `packages/miniapp/src/chat/lib/theme.ts`
- Create: `packages/miniapp/src/chat/AgentPill.tsx`

- [ ] **Step 1: Add dependencies**

```bash
bun add --cwd packages/miniapp react-virtuoso valibot marked dompurify
bun add -d --cwd packages/miniapp @types/dompurify vitest @testing-library/react @testing-library/jest-dom jsdom
```

- [ ] **Step 2: Add vitest config**

Create `packages/miniapp/vitest.config.ts`:
```typescript
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
  },
});
```

Create `packages/miniapp/src/test-setup.ts`:
```typescript
import "@testing-library/jest-dom/vitest";
```

Add `"test": "vitest run"` to `packages/miniapp/package.json` scripts.

- [ ] **Step 3: Implement agentColor with test**

Create `packages/miniapp/src/chat/lib/agentColor.ts`:
```typescript
const PALETTE = [
  "#5b8def", "#7c5cff", "#ff7a45", "#ff5c8a",
  "#23c197", "#f5a623", "#ff6b6b", "#3fb1d8",
  "#9b59b6", "#2ecc71",
];

export function agentColor(agent: string | null | undefined): string {
  if (!agent || agent === "main") return "#7d8898";
  let h = 0;
  for (let i = 0; i < agent.length; i++) h = (h * 31 + agent.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length]!;
}
```

Create `packages/miniapp/src/chat/lib/agentColor.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { agentColor } from "./agentColor";

describe("agentColor", () => {
  it("is deterministic", () => {
    expect(agentColor("backend-engineer")).toBe(agentColor("backend-engineer"));
  });
  it("main agent gets neutral color", () => {
    expect(agentColor("main")).toBe("#7d8898");
  });
});
```

Run: `cd packages/miniapp && bun run test src/chat/lib/agentColor.test.ts`
Expected: PASS.

- [ ] **Step 4: Implement theme.ts**

Create `packages/miniapp/src/chat/lib/theme.ts`:
```typescript
import { useEffect, useState } from "react";
import { getTg } from "../../lib/tg";

export interface ChatTheme {
  bg: string;
  bg2: string;
  text: string;
  textMuted: string;
  bubbleUser: string;
  bubbleUserText: string;
  bubbleClaude: string;
  border: string;
  accent: string;
  accentText: string;
  scheme: "light" | "dark";
}

const LIGHT: ChatTheme = {
  bg: "#ffffff", bg2: "#f5f5f7", text: "#111111", textMuted: "#888888",
  bubbleUser: "#007aff", bubbleUserText: "#ffffff", bubbleClaude: "#f1f1f3",
  border: "rgba(0,0,0,0.08)", accent: "#007aff", accentText: "#ffffff",
  scheme: "light",
};
const DARK: ChatTheme = {
  bg: "#17212b", bg2: "#1e2a36", text: "#ffffff", textMuted: "#8a99a8",
  bubbleUser: "#3b82f6", bubbleUserText: "#ffffff", bubbleClaude: "#243140",
  border: "rgba(255,255,255,0.10)", accent: "#3b82f6", accentText: "#ffffff",
  scheme: "dark",
};

export function useChatTheme(): ChatTheme {
  const [theme, setTheme] = useState<ChatTheme>(() => readTheme());
  useEffect(() => {
    const tg = getTg();
    if (!tg) return;
    const handler = () => setTheme(readTheme());
    const events = (tg as unknown as { onEvent?: (e: string, h: () => void) => void }).onEvent;
    if (typeof events === "function") events.call(tg, "themeChanged", handler);
  }, []);
  return theme;
}

function readTheme(): ChatTheme {
  const tg = getTg();
  if (!tg) return LIGHT;
  const base = tg.colorScheme === "dark" ? DARK : LIGHT;
  const p = tg.themeParams ?? {};
  return {
    ...base,
    bg: p.bg_color ?? base.bg,
    bg2: p.secondary_bg_color ?? base.bg2,
    text: p.text_color ?? base.text,
    textMuted: p.hint_color ?? base.textMuted,
    accent: p.button_color ?? base.accent,
    accentText: p.button_text_color ?? base.accentText,
    bubbleUser: p.button_color ?? base.bubbleUser,
    bubbleUserText: p.button_text_color ?? base.bubbleUserText,
  };
}
```

- [ ] **Step 5: Implement AgentPill**

Create `packages/miniapp/src/chat/AgentPill.tsx`:
```typescript
import { agentColor } from "./lib/agentColor";

export function AgentPill({ agent }: { agent: string | null | undefined }) {
  if (!agent || agent === "main") return null;
  const color = agentColor(agent);
  return (
    <span
      style={{
        display: "inline-block",
        background: color,
        color: "white",
        fontSize: 10,
        padding: "1px 6px",
        borderRadius: 6,
        marginRight: 6,
        verticalAlign: "middle",
        fontWeight: 600,
        letterSpacing: 0.2,
      }}
    >
      {agent}
    </span>
  );
}
```

- [ ] **Step 6: Commit**

```bash
git add packages/miniapp
git commit -m "feat(miniapp): chat libs scaffold (deps, theme, agentColor, AgentPill, vitest setup)"
```

---

### Task 4.2: API client extensions for chat

**Files:**
- Modify: `packages/miniapp/src/lib/api.ts`
- Test: `packages/miniapp/src/lib/api.test.ts`

- [ ] **Step 1: Write failing test**

Create `packages/miniapp/src/lib/api.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApiClient } from "./api";

describe("ApiClient chat extensions", () => {
  let api: ApiClient;
  beforeEach(() => {
    api = new ApiClient("http://t");
    api.setToken("x");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (req) => {
      const r = req as Request;
      if (r.url.endsWith("/api/workspaces/w1/messages?limit=10")) {
        return new Response(JSON.stringify({ messages: [], tool_events: [], next_cursor: null }), { status: 200 });
      }
      if (r.url.endsWith("/api/workspaces/w1/send")) {
        return new Response(JSON.stringify({ id: 7, ts: 1 }), { status: 200 });
      }
      return new Response("nope", { status: 404 });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("messagesPage returns paged data", async () => {
    const r = await api.messagesPage("w1", null, 10);
    expect(r.next_cursor).toBeNull();
  });

  it("sendMessage POSTs json", async () => {
    const r = await api.sendMessage("w1", { text: "hi" });
    expect(r.id).toBe(7);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/miniapp && bun run test src/lib/api.test.ts`
Expected: FAIL — methods missing.

- [ ] **Step 3: Extend ApiClient**

Append to `packages/miniapp/src/lib/api.ts`:

```typescript
import type { ChatPage, ChatAttachment, ApprovalPrompt } from "@mcp-tg/shared";

declare module "./api" {
  interface ApiClient {
    messagesPage(workspaceId: string, cursor: string | null, limit: number): Promise<ChatPage>;
    sendMessage(workspaceId: string, body: { text?: string; attachments?: ChatAttachment[]; correlation_id?: string }): Promise<{ id: number; ts: number }>;
    uploadFile(file: File, onProgress?: (loaded: number, total: number) => void): Promise<ChatAttachment>;
    pendingApprovals(): Promise<ApprovalPrompt[]>;
    decideApproval(id: string, decision: "allow" | "deny"): Promise<void>;
    fileUrl(fileId: string): string;
  }
}

ApiClient.prototype.messagesPage = async function (workspaceId, cursor, limit) {
  const qs = new URLSearchParams();
  if (cursor) qs.set("cursor", cursor);
  qs.set("limit", String(limit));
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/messages?${qs}`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`messages: ${r.status}`);
  return (await r.json()) as ChatPage;
};

ApiClient.prototype.sendMessage = async function (workspaceId, body) {
  const r = await fetch(`${this.baseUrl}/api/workspaces/${workspaceId}/send`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${this.getToken() ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`send: ${r.status}`);
  return (await r.json()) as { id: number; ts: number };
};

ApiClient.prototype.uploadFile = async function (file, onProgress) {
  return new Promise<ChatAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${this.baseUrl}/api/uploads`);
    xhr.setRequestHeader("authorization", `Bearer ${this.getToken() ?? ""}`);
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText) as ChatAttachment);
      } else reject(new Error(`upload ${xhr.status}: ${xhr.responseText}`));
    };
    xhr.onerror = () => reject(new Error("upload network error"));
    const fd = new FormData();
    fd.set("file", file);
    xhr.send(fd);
  });
};

ApiClient.prototype.pendingApprovals = async function () {
  const r = await fetch(`${this.baseUrl}/api/approvals`, {
    headers: { authorization: `Bearer ${this.getToken() ?? ""}` },
  });
  if (!r.ok) throw new Error(`approvals: ${r.status}`);
  const j = (await r.json()) as { items: ApprovalPrompt[] };
  return j.items;
};

ApiClient.prototype.decideApproval = async function (id, decision) {
  const r = await fetch(`${this.baseUrl}/api/approvals/${id}/decide`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${this.getToken() ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ decision }),
  });
  if (!r.ok) throw new Error(`decide: ${r.status}`);
};

ApiClient.prototype.fileUrl = function (fileId) {
  return `${this.baseUrl}/api/files/${fileId}?token=${encodeURIComponent(this.getToken() ?? "")}`;
};
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/miniapp && bun run test src/lib/api.test.ts && bunx tsc --noEmit`

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/lib/api.ts packages/miniapp/src/lib/api.test.ts
git commit -m "feat(miniapp): ApiClient — messagesPage/sendMessage/uploadFile/approvals/fileUrl"
```

---

### Task 4.3: useChatHistory hook (load + WS merge + idempotency)

**Files:**
- Create: `packages/miniapp/src/chat/hooks/useChatHistory.ts`
- Test: `packages/miniapp/src/chat/hooks/useChatHistory.test.tsx`

- [ ] **Step 1: Write failing test**

Create `packages/miniapp/src/chat/hooks/useChatHistory.test.tsx`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChatHistory } from "./useChatHistory";

function makeApi(initial = { messages: [], tool_events: [], next_cursor: null as string | null }) {
  return {
    messagesPage: vi.fn().mockResolvedValue(initial),
  } as unknown as import("../../lib/api").ApiClient;
}

function makeLive() {
  const handlers: ((m: unknown) => void)[] = [];
  return {
    onMessage: (cb: (m: unknown) => void) => {
      handlers.push(cb);
      return () => {
        const i = handlers.indexOf(cb);
        if (i >= 0) handlers.splice(i, 1);
      };
    },
    emit: (m: unknown) => handlers.forEach((h) => h(m)),
  };
}

describe("useChatHistory", () => {
  it("loads initial page and appends WS message.appended", async () => {
    const api = makeApi();
    const live = makeLive();
    const { result } = renderHook(() => useChatHistory({ api, live: live as never, workspaceId: "w1" }));
    await waitFor(() => expect(result.current.items.length).toBe(0));
    act(() => {
      live.emit({
        type: "message.appended",
        workspace_id: "w1",
        kind: "message",
        message: {
          id: 5, workspace_id: "w1", direction: "outbound",
          text: "hi", agent: "main", ts: 1, source: "agent",
          correlation_id: null, attachments: [],
        },
      });
    });
    await waitFor(() => expect(result.current.items.length).toBe(1));
  });

  it("ignores duplicate id", async () => {
    const api = makeApi();
    const live = makeLive();
    const { result } = renderHook(() => useChatHistory({ api, live: live as never, workspaceId: "w1" }));
    const ev = {
      type: "message.appended",
      workspace_id: "w1",
      kind: "message",
      message: {
        id: 5, workspace_id: "w1", direction: "outbound",
        text: "hi", agent: "main", ts: 1, source: "agent",
        correlation_id: null, attachments: [],
      },
    };
    act(() => { live.emit(ev); live.emit(ev); });
    await waitFor(() => expect(result.current.items.length).toBe(1));
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/miniapp && bun run test src/chat/hooks/useChatHistory.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement useChatHistory**

Create `packages/miniapp/src/chat/hooks/useChatHistory.ts`:

```typescript
import { useEffect, useRef, useState, useCallback } from "react";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";
import type { ChatMessage, ToolEvent } from "@mcp-tg/shared";

export type FeedItem =
  | { kind: "message"; data: ChatMessage; sortKey: number }
  | { kind: "tool"; data: ToolEvent; sortKey: number };

export interface UseChatHistoryArgs {
  api: ApiClient;
  live: LiveClient;
  workspaceId: string | null;
}

export interface UseChatHistoryResult {
  items: FeedItem[];
  loading: boolean;
  error: string | null;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  applyOptimistic: (m: ChatMessage) => void;
  replaceOptimistic: (correlationId: string, real: ChatMessage) => void;
  removeOptimistic: (correlationId: string) => void;
}

export function useChatHistory({ api, live, workspaceId }: UseChatHistoryArgs): UseChatHistoryResult {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seenMsg = useRef<Set<number>>(new Set());
  const seenTool = useRef<Set<number>>(new Set());
  const seenCorrelation = useRef<Map<string, number>>(new Map());

  const append = useCallback((next: FeedItem[]) => {
    setItems((prev) => mergeSorted(prev, next));
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    setItems([]); setCursor(null); setHasMore(true);
    seenMsg.current = new Set(); seenTool.current = new Set(); seenCorrelation.current = new Map();
    setLoading(true);
    api.messagesPage(workspaceId, null, 50)
      .then((page) => {
        const out: FeedItem[] = [];
        for (const m of page.messages) {
          if (seenMsg.current.has(m.id)) continue;
          seenMsg.current.add(m.id);
          if (m.correlation_id) seenCorrelation.current.set(m.correlation_id, m.id);
          out.push({ kind: "message", data: m, sortKey: m.ts });
        }
        for (const t of page.tool_events) {
          if (seenTool.current.has(t.id)) continue;
          seenTool.current.add(t.id);
          out.push({ kind: "tool", data: t, sortKey: t.ts });
        }
        append(out);
        setCursor(page.next_cursor);
        setHasMore(!!page.next_cursor);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [workspaceId, api, append]);

  useEffect(() => {
    if (!workspaceId) return;
    const unsub = live.onMessage((m) => {
      if (typeof m !== "object" || m === null) return;
      const ev = m as { type?: string; workspace_id?: string };
      if (ev.workspace_id !== workspaceId) return;
      if (ev.type === "message.appended") {
        const k = ev as never as { kind: "message"|"tool"; message?: ChatMessage; tool_event?: ToolEvent };
        if (k.kind === "message" && k.message) {
          if (seenMsg.current.has(k.message.id)) return;
          seenMsg.current.add(k.message.id);
          if (k.message.correlation_id) seenCorrelation.current.set(k.message.correlation_id, k.message.id);
          append([{ kind: "message", data: k.message, sortKey: k.message.ts }]);
        } else if (k.kind === "tool" && k.tool_event) {
          if (seenTool.current.has(k.tool_event.id)) return;
          seenTool.current.add(k.tool_event.id);
          append([{ kind: "tool", data: k.tool_event, sortKey: k.tool_event.ts }]);
        }
      } else if (ev.type === "message.updated") {
        const k = ev as never as { message: ChatMessage };
        setItems((prev) => prev.map((it) => (it.kind === "message" && it.data.id === k.message.id
          ? { kind: "message", data: k.message, sortKey: k.message.ts } : it)));
      }
    });
    return () => { unsub(); };
  }, [workspaceId, live, append]);

  const loadMore = useCallback(async () => {
    if (!workspaceId || !cursor || loading) return;
    setLoading(true);
    try {
      const page = await api.messagesPage(workspaceId, cursor, 50);
      const out: FeedItem[] = [];
      for (const m of page.messages) {
        if (seenMsg.current.has(m.id)) continue;
        seenMsg.current.add(m.id);
        out.push({ kind: "message", data: m, sortKey: m.ts });
      }
      for (const t of page.tool_events) {
        if (seenTool.current.has(t.id)) continue;
        seenTool.current.add(t.id);
        out.push({ kind: "tool", data: t, sortKey: t.ts });
      }
      append(out);
      setCursor(page.next_cursor);
      setHasMore(!!page.next_cursor);
    } finally { setLoading(false); }
  }, [api, workspaceId, cursor, loading, append]);

  const applyOptimistic = useCallback((m: ChatMessage) => {
    seenMsg.current.add(m.id);
    if (m.correlation_id) seenCorrelation.current.set(m.correlation_id, m.id);
    append([{ kind: "message", data: m, sortKey: m.ts }]);
  }, [append]);

  const replaceOptimistic = useCallback((correlationId: string, real: ChatMessage) => {
    const tmpId = seenCorrelation.current.get(correlationId);
    seenCorrelation.current.set(correlationId, real.id);
    seenMsg.current.add(real.id);
    setItems((prev) => prev.map((it) =>
      it.kind === "message" && it.data.id === tmpId ? { kind: "message", data: real, sortKey: real.ts } : it,
    ));
  }, []);

  const removeOptimistic = useCallback((correlationId: string) => {
    const tmpId = seenCorrelation.current.get(correlationId);
    if (tmpId === undefined) return;
    seenCorrelation.current.delete(correlationId);
    setItems((prev) => prev.filter((it) => !(it.kind === "message" && it.data.id === tmpId)));
  }, []);

  return { items, loading, error, loadMore, hasMore, applyOptimistic, replaceOptimistic, removeOptimistic };
}

function mergeSorted(a: FeedItem[], b: FeedItem[]): FeedItem[] {
  return [...a, ...b].sort((x, y) => x.sortKey - y.sortKey);
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/miniapp && bun run test src/chat/hooks/useChatHistory.test.tsx && bunx tsc --noEmit`

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/chat
git commit -m "feat(miniapp): useChatHistory — load page + merge WS events + dedupe"
```

---

### Task 4.4: useChatSend hook (optimistic + retry)

**Files:**
- Create: `packages/miniapp/src/chat/hooks/useChatSend.ts`
- Test: `packages/miniapp/src/chat/hooks/useChatSend.test.tsx`

- [ ] **Step 1: Write failing test**

Create `packages/miniapp/src/chat/hooks/useChatSend.test.tsx`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChatSend } from "./useChatSend";

function api(send: { resolve?: { id: number; ts: number }; reject?: Error }) {
  return {
    sendMessage: vi.fn().mockImplementation(async () => {
      if (send.reject) throw send.reject;
      return send.resolve;
    }),
    uploadFile: vi.fn(),
  } as never;
}

describe("useChatSend", () => {
  it("calls applyOptimistic then replaceOptimistic on success", async () => {
    const apply = vi.fn();
    const replace = vi.fn();
    const remove = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        api: api({ resolve: { id: 99, ts: 7 } }),
        workspaceId: "w1",
        applyOptimistic: apply,
        replaceOptimistic: replace,
        removeOptimistic: remove,
      }),
    );
    await act(async () => { await result.current.send("hello", []); });
    expect(apply).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(remove).not.toHaveBeenCalled();
  });

  it("calls applyOptimistic then keeps it as failed (no remove) on error", async () => {
    const apply = vi.fn();
    const replace = vi.fn();
    const remove = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        api: api({ reject: new Error("boom") }),
        workspaceId: "w1",
        applyOptimistic: apply,
        replaceOptimistic: replace,
        removeOptimistic: remove,
      }),
    );
    await act(async () => { await result.current.send("hello", []); });
    expect(apply).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.failed.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/miniapp && bun run test src/chat/hooks/useChatSend.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement useChatSend**

Create `packages/miniapp/src/chat/hooks/useChatSend.ts`:

```typescript
import { useCallback, useState } from "react";
import type { ApiClient } from "../../lib/api";
import type { ChatAttachment, ChatMessage } from "@mcp-tg/shared";

export interface UseChatSendArgs {
  api: ApiClient;
  workspaceId: string | null;
  applyOptimistic: (m: ChatMessage) => void;
  replaceOptimistic: (correlationId: string, real: ChatMessage) => void;
  removeOptimistic: (correlationId: string) => void;
}

export interface FailedSend {
  correlation_id: string;
  text: string;
  attachments: ChatAttachment[];
  error: string;
}

export function useChatSend(args: UseChatSendArgs) {
  const [failed, setFailed] = useState<FailedSend[]>([]);

  const send = useCallback(async (text: string, attachments: ChatAttachment[]): Promise<boolean> => {
    if (!args.workspaceId) return false;
    const correlation_id = uuid();
    const tmpMsg: ChatMessage = {
      id: -nowSeq(),
      workspace_id: args.workspaceId,
      direction: "inbound",
      text: text || null,
      agent: null,
      ts: Date.now(),
      source: "miniapp",
      correlation_id,
      attachments,
    };
    args.applyOptimistic(tmpMsg);
    try {
      const r = await args.api.sendMessage(args.workspaceId, { text, attachments, correlation_id });
      args.replaceOptimistic(correlation_id, { ...tmpMsg, id: r.id, ts: r.ts });
      return true;
    } catch (e) {
      setFailed((prev) => [...prev, { correlation_id, text, attachments, error: String(e) }]);
      return false;
    }
  }, [args]);

  const retry = useCallback(async (correlation_id: string) => {
    const item = failed.find((f) => f.correlation_id === correlation_id);
    if (!item) return;
    setFailed((prev) => prev.filter((f) => f.correlation_id !== correlation_id));
    args.removeOptimistic(correlation_id);
    await send(item.text, item.attachments);
  }, [failed, send, args]);

  const discard = useCallback((correlation_id: string) => {
    setFailed((prev) => prev.filter((f) => f.correlation_id !== correlation_id));
    args.removeOptimistic(correlation_id);
  }, [args]);

  return { send, retry, discard, failed };
}

function uuid(): string {
  return crypto.randomUUID();
}

let _seq = 0;
function nowSeq(): number {
  _seq += 1;
  return Date.now() * 1000 + _seq;
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd packages/miniapp && bun run test src/chat/hooks && bunx tsc --noEmit`

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/chat
git commit -m "feat(miniapp): useChatSend — optimistic + failure tracking + retry/discard"
```

---

### Task 4.5: MessageBubble + ToolChip + LivePill (presentational)

**Files:**
- Create: `packages/miniapp/src/chat/MessageBubble.tsx`
- Create: `packages/miniapp/src/chat/ToolChip.tsx`
- Create: `packages/miniapp/src/chat/LivePill.tsx`
- Test: `packages/miniapp/src/chat/MessageBubble.test.tsx`

- [ ] **Step 1: Implement MessageBubble**

Create `packages/miniapp/src/chat/MessageBubble.tsx`:

```typescript
import type { ChatMessage } from "@mcp-tg/shared";
import { AgentPill } from "./AgentPill";
import type { ChatTheme } from "./lib/theme";

export interface MessageBubbleProps {
  msg: ChatMessage;
  theme: ChatTheme;
  status?: "sending" | "failed" | "ok";
  onRetry?: () => void;
  onDiscard?: () => void;
}

export function MessageBubble({ msg, theme, status, onRetry, onDiscard }: MessageBubbleProps) {
  const isUser = msg.direction === "inbound";
  return (
    <div style={{
      display: "flex",
      justifyContent: isUser ? "flex-end" : "flex-start",
      padding: "2px 0",
    }}>
      <div style={{
        maxWidth: "78%",
        background: isUser ? theme.bubbleUser : theme.bubbleClaude,
        color: isUser ? theme.bubbleUserText : theme.text,
        padding: "7px 10px",
        borderRadius: 14,
        ...(isUser ? { borderBottomRightRadius: 4 } : { borderBottomLeftRadius: 4 }),
        opacity: status === "sending" ? 0.6 : 1,
      }}>
        {!isUser && <AgentPill agent={msg.agent} />}
        <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, lineHeight: 1.4 }}>
          {msg.text}
        </div>
        <div style={{ fontSize: 10, marginTop: 2, opacity: 0.7, textAlign: isUser ? "right" : "left" }}>
          {fmtTime(msg.ts)}{status === "sending" ? " · ⏳" : ""}{status === "failed" ? " · ⚠️ failed" : ""}
        </div>
        {status === "failed" && (
          <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
            <button onClick={onRetry} style={btn(theme)}>Retry</button>
            <button onClick={onDiscard} style={btn(theme)}>Discard</button>
          </div>
        )}
      </div>
    </div>
  );
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function btn(theme: ChatTheme): React.CSSProperties {
  return {
    background: theme.bg2, color: theme.text,
    border: `1px solid ${theme.border}`, borderRadius: 8, padding: "2px 8px", fontSize: 11,
  };
}
```

- [ ] **Step 2: Implement ToolChip**

Create `packages/miniapp/src/chat/ToolChip.tsx`:

```typescript
import type { ToolEvent } from "@mcp-tg/shared";
import { AgentPill } from "./AgentPill";
import type { ChatTheme } from "./lib/theme";

export interface ToolChipProps {
  tool: ToolEvent;
  theme: ChatTheme;
  onClick?: () => void;
}

export function ToolChip({ tool, theme, onClick }: ToolChipProps) {
  const dotColor = tool.phase === "error" ? "#ff3b30"
    : tool.phase === "done" ? "#34c759"
    : tool.phase === "progress" ? "#ff9500"
    : "#8a8a8e";
  return (
    <div onClick={onClick} style={{
      cursor: onClick ? "pointer" : "default",
      alignSelf: "flex-start",
      background: theme.bg2,
      border: `1px solid ${theme.border}`,
      borderRadius: 10,
      padding: "5px 9px",
      fontSize: 11,
      color: theme.textMuted,
      display: "inline-flex",
      gap: 6,
      alignItems: "center",
      maxWidth: "78%",
    }}>
      <span style={{ width: 6, height: 6, background: dotColor, borderRadius: "50%" }} />
      <AgentPill agent={tool.agent} />
      <code style={{ color: theme.accent, fontFamily: "ui-monospace, monospace", fontSize: 10.5 }}>{tool.tool_name}</code>
      {tool.args_summary && <span style={{ color: theme.text, opacity: 0.85 }}>{tool.args_summary}</span>}
      {tool.duration_ms != null && <span style={{ marginLeft: "auto", opacity: 0.7 }}>{(tool.duration_ms / 1000).toFixed(1)}s</span>}
    </div>
  );
}
```

- [ ] **Step 3: Implement LivePill**

Create `packages/miniapp/src/chat/LivePill.tsx`:

```typescript
import type { StatusEventRecord } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export function LivePill({ event, theme }: { event: StatusEventRecord | null; theme: ChatTheme }) {
  if (!event || event.phase === "done" || event.phase === "error") return null;
  return (
    <div style={{
      background: theme.bg2,
      borderBottom: `1px solid ${theme.border}`,
      padding: "8px 12px",
      display: "flex",
      gap: 8,
      alignItems: "center",
      fontSize: 12,
      color: theme.text,
    }}>
      <span style={{
        width: 10, height: 10, borderRadius: "50%",
        border: `2px solid ${theme.accent}`, borderTopColor: "transparent",
        display: "inline-block",
        animation: "spin 1s linear infinite",
      }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <strong style={{ fontWeight: 500 }}>{event.title}</strong>
      {event.detail && <span style={{ opacity: 0.7 }}>· {event.detail}</span>}
      {typeof event.progress === "number" && (
        <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
          {Math.round(event.progress * 100)}%
        </span>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Smoke render test**

Create `packages/miniapp/src/chat/MessageBubble.test.tsx`:

```typescript
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MessageBubble } from "./MessageBubble";

const theme = {
  bg: "#fff", bg2: "#eee", text: "#000", textMuted: "#888",
  bubbleUser: "#007aff", bubbleUserText: "#fff", bubbleClaude: "#f1f1f3",
  border: "#ddd", accent: "#007aff", accentText: "#fff", scheme: "light" as const,
};

describe("MessageBubble", () => {
  it("renders text", () => {
    const r = render(<MessageBubble theme={theme} msg={{
      id: 1, workspace_id: "w1", direction: "outbound",
      text: "hello", agent: "main", ts: Date.now(), source: "agent",
      correlation_id: null, attachments: [],
    }} />);
    expect(r.getByText("hello")).toBeTruthy();
  });
});
```

- [ ] **Step 5: Run, expect PASS**

Run: `cd packages/miniapp && bun run test src/chat`

- [ ] **Step 6: Commit**

```bash
git add packages/miniapp/src/chat
git commit -m "feat(miniapp): MessageBubble + ToolChip + LivePill (theme-aware)"
```

---

### Task 4.6: MessageFeed (virtualized list)

**Files:**
- Create: `packages/miniapp/src/chat/MessageFeed.tsx`

- [ ] **Step 1: Implement**

Create `packages/miniapp/src/chat/MessageFeed.tsx`:

```typescript
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useRef, useEffect } from "react";
import type { FeedItem } from "./hooks/useChatHistory";
import type { ChatTheme } from "./lib/theme";
import { MessageBubble } from "./MessageBubble";
import { ToolChip } from "./ToolChip";

export interface MessageFeedProps {
  items: FeedItem[];
  theme: ChatTheme;
  onLoadMore?: () => void;
  onToolClick?: (toolEventId: number) => void;
  failed: Map<string, "failed">;
  optimistic: Map<string, "sending">;
  onRetry: (correlationId: string) => void;
  onDiscard: (correlationId: string) => void;
}

export function MessageFeed(props: MessageFeedProps) {
  const ref = useRef<VirtuosoHandle>(null);
  const lastIdx = useRef(props.items.length - 1);
  useEffect(() => {
    if (props.items.length > lastIdx.current) {
      ref.current?.scrollToIndex({ index: props.items.length - 1, behavior: "auto" });
    }
    lastIdx.current = props.items.length;
  }, [props.items.length]);

  return (
    <Virtuoso
      ref={ref}
      style={{ flex: 1, background: props.theme.bg }}
      data={props.items}
      startReached={() => props.onLoadMore?.()}
      itemContent={(_, it) => {
        if (it.kind === "tool") {
          return (
            <div style={{ padding: "2px 10px" }}>
              <ToolChip tool={it.data} theme={props.theme} onClick={() => props.onToolClick?.(it.data.id)} />
            </div>
          );
        }
        const corr = it.data.correlation_id;
        const status = corr
          ? (props.failed.get(corr) ?? props.optimistic.get(corr) ?? "ok")
          : "ok";
        return (
          <div style={{ padding: "2px 10px" }}>
            <MessageBubble
              msg={it.data}
              theme={props.theme}
              status={status === "ok" ? undefined : status}
              onRetry={corr ? () => props.onRetry(corr) : undefined}
              onDiscard={corr ? () => props.onDiscard(corr) : undefined}
            />
          </div>
        );
      }}
    />
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `cd packages/miniapp && bunx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add packages/miniapp/src/chat/MessageFeed.tsx
git commit -m "feat(miniapp): MessageFeed (virtualized via react-virtuoso)"
```

---

### Task 4.7: Composer (text + send) — minimal, no attach yet

**Files:**
- Create: `packages/miniapp/src/chat/Composer.tsx`

- [ ] **Step 1: Implement**

Create `packages/miniapp/src/chat/Composer.tsx`:

```typescript
import { useState } from "react";
import type { ChatTheme } from "./lib/theme";
import type { ChatAttachment } from "@mcp-tg/shared";

export interface ComposerProps {
  theme: ChatTheme;
  onSend: (text: string, attachments: ChatAttachment[]) => Promise<boolean>;
  draftKey: string;
  // optional slot — Slice 5 will plug attach UI here
  slot?: React.ReactNode;
  pendingAttachments?: ChatAttachment[];
  onClearAttachments?: () => void;
}

export function Composer({ theme, onSend, draftKey, slot, pendingAttachments, onClearAttachments }: ComposerProps) {
  const [text, setText] = useState<string>(() => localStorage.getItem(draftKey) ?? "");
  const [busy, setBusy] = useState(false);

  const handleChange = (v: string) => {
    setText(v);
    localStorage.setItem(draftKey, v);
  };

  const submit = async () => {
    const t = text.trim();
    if (!t && !(pendingAttachments?.length)) return;
    setBusy(true);
    const ok = await onSend(t, pendingAttachments ?? []);
    setBusy(false);
    if (ok) {
      handleChange("");
      onClearAttachments?.();
    }
  };

  return (
    <div style={{
      borderTop: `1px solid ${theme.border}`,
      padding: 8,
      background: theme.bg2,
      display: "flex",
      flexDirection: "column",
      gap: 6,
    }}>
      {slot}
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <textarea
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          placeholder="Сообщение…"
          rows={1}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          style={{
            flex: 1, resize: "none", minHeight: 32, maxHeight: 140,
            border: `1px solid ${theme.border}`, borderRadius: 18,
            padding: "6px 12px", background: theme.bg, color: theme.text,
            fontSize: 13, fontFamily: "inherit",
          }}
        />
        <button disabled={busy} onClick={submit} style={{
          width: 32, height: 32, border: "none", borderRadius: "50%",
          background: theme.accent, color: theme.accentText, fontSize: 14,
          cursor: busy ? "wait" : "pointer",
        }}>▲</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add packages/miniapp/src/chat/Composer.tsx
git commit -m "feat(miniapp): Composer (textarea + send + draft persistence)"
```

---

### Task 4.8: Chat container (assembles everything) + replace tab

**Files:**
- Create: `packages/miniapp/src/chat/Chat.tsx`
- Modify: `packages/miniapp/src/tabs/Chat.tsx`
- Modify: `packages/miniapp/src/App.tsx` — pass `api`/`live` into Chat tab
- Modify: `packages/miniapp/src/lib/ws.ts` — accept callback for status events to feed LivePill

- [ ] **Step 1: Add latest-status capture in WS or Chat**

Inside `Chat.tsx` we'll subscribe to the same LiveClient's `onMessage` for `status_event` to feed LivePill. No change to ws.ts needed.

- [ ] **Step 2: Implement Chat container**

Create `packages/miniapp/src/chat/Chat.tsx`:

```typescript
import { useEffect, useState, useMemo } from "react";
import type { StatusEventRecord, WorkspaceSummary } from "@mcp-tg/shared";
import type { ApiClient } from "../lib/api";
import type { LiveClient } from "../lib/ws";
import { useChatHistory } from "./hooks/useChatHistory";
import { useChatSend } from "./hooks/useChatSend";
import { useChatTheme } from "./lib/theme";
import { MessageFeed } from "./MessageFeed";
import { LivePill } from "./LivePill";
import { Composer } from "./Composer";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";

export function Chat({ api, live }: { api: ApiClient; live: LiveClient }) {
  const theme = useChatTheme();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [livePillEvent, setLivePillEvent] = useState<StatusEventRecord | null>(null);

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
    const unsub = live.onMessage((m) => {
      if (typeof m === "object" && m && (m as { type?: string }).type === "status_event") {
        const ev = (m as { event: StatusEventRecord; workspace_id: string });
        if (ev.workspace_id === current) setLivePillEvent(ev.event);
      }
    });
    return () => { unsub(); live.close(); };
  }, [current, api, live]);

  const history = useChatHistory({ api, live, workspaceId: current });
  const send = useChatSend({
    api, workspaceId: current,
    applyOptimistic: history.applyOptimistic,
    replaceOptimistic: history.replaceOptimistic,
    removeOptimistic: history.removeOptimistic,
  });

  const failedMap = useMemo(() => {
    const m = new Map<string, "failed">();
    for (const f of send.failed) m.set(f.correlation_id, "failed");
    return m;
  }, [send.failed]);

  const optimisticMap = useMemo(() => {
    const m = new Map<string, "sending">();
    for (const it of history.items) {
      if (it.kind === "message" && it.data.id < 0 && it.data.correlation_id) {
        if (!failedMap.has(it.data.correlation_id)) m.set(it.data.correlation_id, "sending");
      }
    }
    return m;
  }, [history.items, failedMap]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: theme.bg, color: theme.text }}>
      <div style={{ padding: "8px 12px", borderBottom: `1px solid ${theme.border}` }}>
        <WorkspaceSelector
          workspaces={workspaces}
          current={current}
          onChange={(id) => { setCurrent(id); api.setDefaultWorkspace(id); }}
        />
      </div>
      <LivePill event={livePillEvent} theme={theme} />
      <MessageFeed
        items={history.items}
        theme={theme}
        onLoadMore={history.hasMore ? () => void history.loadMore() : undefined}
        failed={failedMap}
        optimistic={optimisticMap}
        onRetry={send.retry}
        onDiscard={send.discard}
      />
      <Composer
        theme={theme}
        draftKey={`draft:${current ?? "_"}`}
        onSend={send.send}
      />
    </div>
  );
}
```

- [ ] **Step 3: Replace tab stub**

Replace `packages/miniapp/src/tabs/Chat.tsx`:

```typescript
export { Chat } from "../chat/Chat";
```

- [ ] **Step 4: Wire props in App.tsx**

In `packages/miniapp/src/App.tsx`, change `<Chat />` to:
```tsx
{tab === "chat" && <Chat api={api} live={live} />}
```

- [ ] **Step 5: Build + sanity check**

Run:
```bash
cd packages/miniapp && bun run build && bunx tsc --noEmit
```

- [ ] **Step 6: Commit**

```bash
git add packages/miniapp
git commit -m "feat(miniapp): Chat container — feed + LivePill + composer + workspace selector"
```

---

## SLICE 5 — Attachments + approvals + markdown

### Task 5.1: AttachmentTile + composer attach UI

**Files:**
- Create: `packages/miniapp/src/chat/AttachmentTile.tsx`
- Modify: `packages/miniapp/src/chat/Composer.tsx`
- Modify: `packages/miniapp/src/chat/Chat.tsx`
- Modify: `packages/miniapp/src/chat/MessageBubble.tsx` — render attachments

- [ ] **Step 1: Implement AttachmentTile**

Create `packages/miniapp/src/chat/AttachmentTile.tsx`:

```typescript
import type { ChatAttachment } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export interface AttachmentTileProps {
  att: ChatAttachment;
  theme: ChatTheme;
  fileUrl: (id: string) => string;
  onRemove?: () => void;
  progress?: number; // 0..1
}

export function AttachmentTile({ att, theme, fileUrl, onRemove, progress }: AttachmentTileProps) {
  const isImage = (att.mime ?? "").startsWith("image/");
  const url = fileUrl(att.file_id);
  return (
    <div style={{
      display: "flex", gap: 8, alignItems: "center",
      border: `1px solid ${theme.border}`, borderRadius: 8, padding: 6,
      background: theme.bg, fontSize: 12, color: theme.text,
      position: "relative",
    }}>
      {isImage ? (
        <img src={url} alt={att.name ?? ""} style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 4 }} />
      ) : (
        <div style={{
          width: 40, height: 40, borderRadius: 4, background: theme.bg2,
          display: "flex", alignItems: "center", justifyContent: "center", color: theme.textMuted,
        }}>📄</div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {isImage ? "image" : (att.name ?? "file")}
        </div>
        <div style={{ color: theme.textMuted, fontSize: 11 }}>
          {(att.size / 1024).toFixed(1)} KB
        </div>
        {progress !== undefined && progress < 1 && (
          <div style={{ height: 2, background: theme.bg2, marginTop: 2 }}>
            <div style={{ width: `${Math.round(progress * 100)}%`, height: "100%", background: theme.accent }} />
          </div>
        )}
      </div>
      {onRemove && (
        <button onClick={onRemove} style={{
          background: "transparent", border: "none", color: theme.textMuted, fontSize: 16, cursor: "pointer",
        }}>×</button>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Update MessageBubble to render attachments**

In `MessageBubble.tsx`, after the `<div>{msg.text}</div>` and before the meta line, insert:

```tsx
{msg.attachments.length > 0 && (
  <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
    {msg.attachments.map((a) => (
      <AttachmentTile key={a.file_id} att={a} theme={theme} fileUrl={(id) => `/api/files/${id}`} />
    ))}
  </div>
)}
```

Add `import { AttachmentTile } from "./AttachmentTile";` at top.

- [ ] **Step 3: Wire attach UI into Composer.tsx via slot**

In `Chat.tsx`, manage attach state and feed to Composer:

```tsx
const [pending, setPending] = useState<ChatAttachment[]>([]);
const [progress, setProgress] = useState<Record<string, number>>({});

const onPickFiles = async (files: FileList) => {
  for (const f of Array.from(files)) {
    try {
      const meta = await api.uploadFile(f, (loaded, total) => {
        setProgress((p) => ({ ...p, [f.name]: loaded / total }));
      });
      setPending((prev) => [...prev, meta]);
    } catch (e) {
      alert(`upload failed: ${String(e)}`);
    }
  }
};
```

Pass to Composer:
```tsx
<Composer
  theme={theme}
  draftKey={`draft:${current ?? "_"}`}
  onSend={send.send}
  pendingAttachments={pending}
  onClearAttachments={() => { setPending([]); setProgress({}); }}
  slot={
    <>
      {pending.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {pending.map((a) => (
            <AttachmentTile
              key={a.file_id}
              att={a}
              theme={theme}
              fileUrl={(id) => api.fileUrl(id)}
              onRemove={() => setPending((prev) => prev.filter((x) => x.file_id !== a.file_id))}
            />
          ))}
        </div>
      )}
      <label style={{ alignSelf: "flex-start", color: theme.textMuted, fontSize: 18, cursor: "pointer" }}>
        ＋
        <input
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => { if (e.target.files) void onPickFiles(e.target.files); e.target.value = ""; }}
        />
      </label>
    </>
  }
/>
```

Add imports: `useState`, `AttachmentTile`, `ChatAttachment`.

- [ ] **Step 4: Build + smoke**

Run: `cd packages/miniapp && bun run build && bunx tsc --noEmit`

- [ ] **Step 5: Commit**

```bash
git add packages/miniapp/src/chat
git commit -m "feat(miniapp): attachments — AttachmentTile + composer attach + bubble render"
```

---

### Task 5.2: ApprovalCard + useApprovals hook + inline rendering

**Files:**
- Create: `packages/miniapp/src/chat/ApprovalCard.tsx`
- Create: `packages/miniapp/src/chat/hooks/useApprovals.ts`
- Modify: `packages/miniapp/src/chat/Chat.tsx` — render pending bar
- Modify: `packages/miniapp/src/App.tsx` — show badge on Status tab while pending

- [ ] **Step 1: Write useApprovals**

Create `packages/miniapp/src/chat/hooks/useApprovals.ts`:

```typescript
import { useEffect, useState } from "react";
import type { ApprovalPrompt } from "@mcp-tg/shared";
import type { ApiClient } from "../../lib/api";
import type { LiveClient } from "../../lib/ws";

export function useApprovals(api: ApiClient, live: LiveClient): {
  pending: ApprovalPrompt[];
  decide: (id: string, decision: "allow" | "deny") => Promise<void>;
} {
  const [pending, setPending] = useState<ApprovalPrompt[]>([]);

  useEffect(() => {
    api.pendingApprovals().then(setPending).catch(() => {});
  }, [api]);

  useEffect(() => {
    return live.onMessage((m) => {
      const ev = m as { type?: string };
      if (ev.type === "approval.pending") {
        const a = (m as { approval: ApprovalPrompt }).approval;
        setPending((prev) => prev.some((p) => p.id === a.id) ? prev : [...prev, a]);
      } else if (ev.type === "approval.resolved") {
        const id = (m as { id: string }).id;
        setPending((prev) => prev.filter((p) => p.id !== id));
      }
    });
  }, [live]);

  const decide = async (id: string, decision: "allow" | "deny") => {
    await api.decideApproval(id, decision);
    setPending((prev) => prev.filter((p) => p.id !== id));
  };

  return { pending, decide };
}
```

- [ ] **Step 2: Implement ApprovalCard**

Create `packages/miniapp/src/chat/ApprovalCard.tsx`:

```typescript
import type { ApprovalPrompt } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export function ApprovalCard({
  prompt, theme, onAllow, onDeny,
}: {
  prompt: ApprovalPrompt;
  theme: ChatTheme;
  onAllow: () => void;
  onDeny: () => void;
}) {
  return (
    <div style={{
      border: `1px solid ${theme.accent}`,
      borderRadius: 10,
      background: theme.bg2,
      padding: 10,
      margin: "6px 10px",
      display: "flex", flexDirection: "column", gap: 6,
    }}>
      <div style={{ fontSize: 12, color: theme.textMuted }}>
        Approval requested
      </div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{prompt.tool_name}</div>
      <pre style={{
        margin: 0, fontFamily: "ui-monospace, monospace", fontSize: 11,
        background: theme.bg, padding: 6, borderRadius: 6,
        maxHeight: 120, overflow: "auto", whiteSpace: "pre-wrap",
      }}>{prompt.params_preview}</pre>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button onClick={onDeny} style={btnStyle(theme, false)}>Deny</button>
        <button onClick={onAllow} style={btnStyle(theme, true)}>Allow</button>
      </div>
    </div>
  );
}

function btnStyle(theme: ChatTheme, primary: boolean): React.CSSProperties {
  return {
    background: primary ? theme.accent : theme.bg,
    color: primary ? theme.accentText : theme.text,
    border: `1px solid ${theme.border}`,
    padding: "4px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer",
  };
}
```

- [ ] **Step 3: Wire pending into Chat.tsx**

In `Chat.tsx` add:
```tsx
import { useApprovals } from "./hooks/useApprovals";
import { ApprovalCard } from "./ApprovalCard";

const approvals = useApprovals(api, live);
```

Render right under `<LivePill ...>` (above MessageFeed):
```tsx
{approvals.pending.map((p) => (
  <ApprovalCard
    key={p.id}
    prompt={p}
    theme={theme}
    onAllow={() => void approvals.decide(p.id, "allow")}
    onDeny={() => void approvals.decide(p.id, "deny")}
  />
))}
```

- [ ] **Step 4: Badge on Status tab in App.tsx**

In `App.tsx`, hoist approvals into the App and pass count to the Status tab button:

Replace the App with this minimal change set:

```tsx
import { useApprovals } from "./chat/hooks/useApprovals";

// inside App, after hooks:
const approvals = useApprovals(api, live);
const pendingCount = approvals.pending.length;

// inside the tabs render, replace the Status button label:
{t === "status" ? `Status${pendingCount ? ` (${pendingCount})` : ""}` : t === "chat" ? "Chat" : "Tasks"}
```

(Important — `useApprovals` registers an `onMessage` listener; `live` must already be connected. App will share the same instance with Chat.)

- [ ] **Step 5: Build + typecheck**

Run: `cd packages/miniapp && bun run build && bunx tsc --noEmit`

- [ ] **Step 6: Commit**

```bash
git add packages/miniapp
git commit -m "feat(miniapp): inline ApprovalCard + useApprovals + Status badge"
```

---

### Task 5.3: MarkdownView (GFM + sanitize + shiki)

**Files:**
- Create: `packages/miniapp/src/chat/MarkdownView.tsx`
- Modify: `packages/miniapp/src/chat/MessageBubble.tsx` — replace plain text render with MarkdownView for outbound messages
- Test: `packages/miniapp/src/chat/MarkdownView.test.tsx`

- [ ] **Step 1: Write failing test for sanitize**

Create `packages/miniapp/src/chat/MarkdownView.test.tsx`:

```typescript
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MarkdownView } from "./MarkdownView";

describe("MarkdownView", () => {
  it("renders bold/italic/code", () => {
    const r = render(<MarkdownView source="**hi** *yo* `x`" />);
    expect(r.container.innerHTML).toContain("<strong>hi</strong>");
    expect(r.container.innerHTML).toContain("<em>yo</em>");
    expect(r.container.innerHTML).toContain("<code>x</code>");
  });

  it("strips script tags", () => {
    const r = render(<MarkdownView source={`<script>alert(1)</script>safe`} />);
    expect(r.container.innerHTML).not.toContain("<script>");
    expect(r.container.textContent).toContain("safe");
  });

  it("blocks external image src", () => {
    const r = render(<MarkdownView source={"![x](https://evil.example/x.png)"} />);
    const img = r.container.querySelector("img");
    expect(img).toBeNull();
  });

  it("allows internal /api/files/<id> images", () => {
    const r = render(<MarkdownView source={"![x](/api/files/abc)"} />);
    expect(r.container.querySelector("img")).not.toBeNull();
  });

  it("renders GFM tables", () => {
    const r = render(<MarkdownView source={"| a | b |\n|---|---|\n| 1 | 2 |"} />);
    expect(r.container.querySelector("table")).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd packages/miniapp && bun run test src/chat/MarkdownView.test.tsx`

- [ ] **Step 3: Implement MarkdownView**

Create `packages/miniapp/src/chat/MarkdownView.tsx`:

```typescript
import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

const ALLOWED_TAGS = [
  "a","p","ul","ol","li","code","pre","blockquote",
  "h1","h2","h3","h4","h5","h6","table","thead","tbody","tr","td","th",
  "img","hr","br","em","strong","del","input","span","div",
];
const ALLOWED_ATTR = ["href","src","alt","title","class","colspan","rowspan","type","disabled","checked"];

marked.setOptions({ gfm: true, breaks: true });

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) {
      node.removeAttribute("href");
    } else {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  }
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    const ok = src.startsWith("/api/files/");
    if (!ok) (node as Element).remove();
  }
  if (node.tagName === "INPUT") {
    if (node.getAttribute("type") !== "checkbox") (node as Element).remove();
    else node.setAttribute("disabled", "true");
  }
});

export function MarkdownView({ source }: { source: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(source, { async: false }) as string;
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS, ALLOWED_ATTR });
  }, [source]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
```

- [ ] **Step 4: Use in MessageBubble (outbound only)**

In `MessageBubble.tsx`, replace `<div style={{ whiteSpace: "pre-wrap"… }}>{msg.text}</div>` with:

```tsx
{isUser ? (
  <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, lineHeight: 1.4 }}>
    {msg.text}
  </div>
) : msg.text ? (
  <MarkdownView source={msg.text} />
) : null}
```

Add `import { MarkdownView } from "./MarkdownView";`.

- [ ] **Step 5: Run tests + build**

Run: `cd packages/miniapp && bun run test && bun run build`

- [ ] **Step 6: Commit**

```bash
git add packages/miniapp
git commit -m "feat(miniapp): MarkdownView (GFM + DOMPurify + safe links/images)"
```

---

### Task 5.4: Code highlighting via shiki (lazy)

**Files:**
- Modify: `packages/miniapp/src/chat/MarkdownView.tsx`
- Add dep: `shiki`

- [ ] **Step 1: Install**

```bash
bun add --cwd packages/miniapp shiki
```

- [ ] **Step 2: Lazy-highlight code blocks after render**

Inside `MarkdownView.tsx`, replace the component body with:

```typescript
import { useMemo, useEffect, useRef } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

// ... (keep ALLOWED_TAGS/ATTR + marked setOptions + addHook from previous task)

let highlighter: { codeToHtml: (code: string, opts: { lang: string; theme: string }) => string } | null = null;
async function getHighlighter() {
  if (highlighter) return highlighter;
  const { createHighlighter } = await import("shiki");
  highlighter = await createHighlighter({
    themes: ["github-dark", "github-light"],
    langs: ["typescript", "javascript", "tsx", "json", "bash", "python", "go", "sql", "rust"],
  });
  return highlighter;
}

export function MarkdownView({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const html = useMemo(() => {
    const raw = marked.parse(source, { async: false }) as string;
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS, ALLOWED_ATTR });
  }, [source]);

  useEffect(() => {
    if (!ref.current) return;
    const blocks = ref.current.querySelectorAll<HTMLPreElement>("pre > code");
    if (blocks.length === 0) return;
    let cancelled = false;
    void (async () => {
      const hl = await getHighlighter();
      if (cancelled) return;
      blocks.forEach((codeEl) => {
        const lang = (codeEl.className.match(/language-([\w-]+)/)?.[1] ?? "text").toLowerCase();
        const out = hl.codeToHtml(codeEl.textContent ?? "", { lang, theme: "github-dark" });
        const wrapper = document.createElement("div");
        wrapper.innerHTML = out;
        const next = wrapper.firstElementChild;
        if (next) codeEl.parentElement?.replaceWith(next);
      });
    })();
    return () => { cancelled = true; };
  }, [html]);

  return <div ref={ref} className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
```

- [ ] **Step 3: Build + typecheck**

Run: `cd packages/miniapp && bun run build && bunx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add packages/miniapp
git commit -m "feat(miniapp): MarkdownView lazy code highlighting via shiki"
```

---

### Task 5.5: End-to-end smoke (extend existing e2e)

**Files:**
- Modify: `packages/daemon/tests/e2e-smoke.test.ts`

- [ ] **Step 1: Inspect existing e2e**

Run: `cat packages/daemon/tests/e2e-smoke.test.ts`

- [ ] **Step 2: Add miniapp send → echo scenario**

Append a new `it()` block that:
1. Spins up daemon HTTP+WS
2. JWT-signs as a test user
3. POSTs `/api/workspaces/:id/send {text:"hi"}`
4. Subscribes to WS `/ws?...` and asserts a `message.appended` arrives within 1s

- [ ] **Step 3: Run, fix, commit**

```bash
cd packages/daemon && bun test tests/e2e-smoke.test.ts
git add packages/daemon/tests/e2e-smoke.test.ts
git commit -m "test(daemon): e2e — miniapp send round-trip via WS"
```

---

## Self-Review

**Spec coverage:**
- ✅ Hybrid feed → MessageFeed + ToolChip + MessageBubble (4.5–4.6)
- ✅ Sticky live-pill → LivePill (4.5)
- ✅ Persistent SQLite history per workspace + pagination → 1.1, 1.2, 2.4, 4.3
- ✅ Two-way attachments → 2.6, 5.1
- ✅ Inline approval cards + Status badge → 3.1, 3.2, 5.2
- ✅ GFM markdown sanitize+shiki → 5.3, 5.4
- ✅ Agent pill-tag → 4.1 (AgentPill)
- ✅ TG theme integration → 4.1 (theme.ts)
- ✅ WS broadcast for chat events → 2.1
- ✅ Idempotency by correlation_id → 2.3, 2.5, 4.4
- ✅ Tool-tagged status events persisted → 2.8

**Type consistency:**
- `ChatMessage`, `ToolEvent`, `ChatAttachment`, `ApprovalPrompt`, `ChatPage`, `ChatWsEvent` — defined once in `packages/shared/src/chat.ts`, used everywhere.
- `MessageSource` exported from both shared (runtime schema) and `packages/daemon/src/db/messages.ts` (TS-only) — names match.
- `rowToMessage` defined once in `packages/daemon/src/chat/dispatcher.ts` and re-imported elsewhere.

**Placeholder scan:** None.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-04-19-miniapp-chat.md`.
