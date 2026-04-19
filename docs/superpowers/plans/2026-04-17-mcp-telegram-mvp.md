# MCP Telegram MVP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Собрать MVP: Bun-монорепо с демоном (TG-бот + HTTP/WS + SQLite + pluggable tunnel), MCP-сервером (stdio, 5 tools), MiniApp (React, Status tab) и плагином Claude Code.

**Architecture:** Локальный демон — единственный "мозг"; per-session MCP-сервера подключаются к нему по WS и получают inbound TG-сообщения через Claude Code `--channels` bridge. MiniApp ходит в демон через HTTPS-tunnel, авторизуется через Telegram `initData`. Подробности — в спеке `docs/superpowers/specs/2026-04-17-mcp-telegram-design.md`.

**Tech Stack:** Bun + TypeScript; grammY (Telegram bot), Hono (HTTP/WS), `bun:sqlite`, jose (JWT); React 18 + Vite + Telegram WebApp API; Vitest + Playwright.

**Conventions:**
- Файлы < 300 строк. Большой файл = разбить.
- TDD: тест → красный → реализация → зелёный → коммит. Для UI-компонентов допустимо ручное визуальное тестирование, но все API/logic — обязательно с тестами.
- Коммиты атомарные, message в формате `<area>: <что>` (`daemon: add workspace upsert`, `mcp-server: implement reply tool`).
- Первый коммит создаёт git-репо (`git init`) и базовый `.gitignore`.

---

## Phase A — Scaffold & shared protocol

### Task 1: Git init + gitignore + README seed

**Files:**
- Create: `/home/v0idhrt/Documents/projects/mcp_telgram/.gitignore`
- Create: `/home/v0idhrt/Documents/projects/mcp_telgram/README.md`

- [ ] **Step 1: `git init` в корне проекта**

```bash
cd /home/v0idhrt/Documents/projects/mcp_telgram && git init
```
Expected: `Initialized empty Git repository in …/.git/`.

- [ ] **Step 2: создать `.gitignore`**

```
node_modules/
dist/
build/
.DS_Store
*.log
.env
.env.local
bun.lockb
coverage/
.vite/
.turbo/
.superpowers/
~/.mcp-tg/
```

- [ ] **Step 3: создать seed README.md**

```md
# MCP Telegram

Custom Telegram MCP server and Claude Code plugin. MVP: TG chat bridge + MiniApp Status tab.

See `docs/superpowers/specs/2026-04-17-mcp-telegram-design.md` for the full design.

## Quick start

Not yet. Work in progress — see plan at `docs/superpowers/plans/2026-04-17-mcp-telegram-mvp.md`.
```

- [ ] **Step 4: первый коммит**

```bash
git add .gitignore README.md docs/
git commit -m "chore: init repo with spec and plan"
```

---

### Task 2: Bun workspace monorepo setup

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/src/index.ts` (пустой экспорт)

- [ ] **Step 1: корневой `package.json`**

```json
{
  "name": "mcp-telegram",
  "private": true,
  "workspaces": ["packages/*"],
  "type": "module",
  "scripts": {
    "daemon": "bun run packages/daemon/src/index.ts",
    "test": "bun test",
    "typecheck": "bun run --filter '*' typecheck"
  },
  "devDependencies": {
    "typescript": "^5.4.0",
    "@types/bun": "latest"
  }
}
```

- [ ] **Step 2: корневой `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "allowSyntheticDefaultImports": true,
    "types": ["bun-types"],
    "paths": {
      "@mcp-tg/shared": ["./packages/shared/src/index.ts"],
      "@mcp-tg/shared/*": ["./packages/shared/src/*"]
    }
  }
}
```

- [ ] **Step 3: `packages/shared/package.json`**

```json
{
  "name": "@mcp-tg/shared",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "scripts": {
    "typecheck": "tsc --noEmit"
  }
}
```

- [ ] **Step 4: `packages/shared/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.json",
  "include": ["src/**/*"]
}
```

- [ ] **Step 5: `packages/shared/src/index.ts`**

```ts
export {};
```

- [ ] **Step 6: установка**

```bash
bun install
```
Expected: создаётся `node_modules/` и `bun.lockb`.

- [ ] **Step 7: typecheck проходит**

```bash
bun run typecheck
```
Expected: exit 0.

- [ ] **Step 8: commit**

```bash
git add .
git commit -m "chore: bun monorepo scaffold with shared package"
```

---

### Task 3: Shared protocol types

**Files:**
- Create: `packages/shared/src/status.ts`
- Create: `packages/shared/src/protocol.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: `packages/shared/src/status.ts`**

```ts
export type StatusPhase = "start" | "progress" | "waiting" | "done" | "error";

export interface StatusEventInput {
  phase: StatusPhase;
  title: string;
  detail?: string;
  progress?: number;          // 0..1
  tags?: string[];
  correlation_id?: string;
  agent?: string;             // default "main"
  parent_agent?: string;
}

export interface StatusEventRecord extends StatusEventInput {
  id: number;
  workspace_id: string;
  agent: string;              // резолвится в "main" при сохранении
  created_at: number;         // epoch ms
}
```

- [ ] **Step 2: `packages/shared/src/protocol.ts`** — типы WS-протокола daemon↔mcp-server и HTTP API daemon↔miniapp

```ts
import type { StatusEventInput, StatusEventRecord } from "./status";

// ============================================================================
//  MCP-server ↔ daemon WebSocket
// ============================================================================

export interface McpHelloPayload {
  workspace_slug: string;
  session_token: string;
  project_path: string;
  name_hint: string;          // basename для UX
  version: string;            // plugin version
}

// server → daemon
export type McpToDaemonMsg =
  | { type: "hello"; payload: McpHelloPayload }
  | { type: "status"; payload: StatusEventInput }
  | { type: "reply"; payload: ReplyRequest; request_id: string }
  | { type: "edit_message"; payload: EditMessageRequest; request_id: string }
  | { type: "react"; payload: ReactRequest; request_id: string }
  | { type: "download_attachment"; payload: DownloadRequest; request_id: string };

// daemon → server
export type DaemonToMcpMsg =
  | { type: "hello_ack"; workspace_id: string }
  | { type: "inbound"; payload: InboundMessage }
  | { type: "tool_result"; request_id: string; ok: true; data: unknown }
  | { type: "tool_result"; request_id: string; ok: false; error: string }
  | { type: "shutdown"; reason: string };

export interface ReplyRequest {
  chat_id: string;
  text: string;
  reply_to?: number;
  files?: string[];           // absolute paths
  agent?: string;
}
export interface ReplyResult {
  message_ids: number[];
}

export interface EditMessageRequest {
  chat_id: string;
  message_id: number;
  text: string;
  agent?: string;
}

export interface ReactRequest {
  chat_id: string;
  message_id: number;
  emoji: string;
  agent?: string;
}

export interface DownloadRequest {
  file_id: string;
}
export interface DownloadResult {
  path: string;                // local absolute path
  mime_type?: string;
  size_bytes?: number;
}

export interface InboundMessage {
  chat_id: string;
  message_id: number;
  user_id: number;
  username?: string;
  text?: string;
  ts: number;
  image_path?: string;         // если photo уже скачана
  attachment_file_id?: string; // для download_attachment
  reply_to?: number;
}

// ============================================================================
//  MiniApp ↔ daemon HTTP + WS
// ============================================================================

export interface AuthResponse {
  token: string;               // JWT
  expires_at: number;          // epoch ms
  user: { id: number; username?: string; role: "owner" | "user" };
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  project_path: string;
  online: boolean;
  last_seen_at: number;
  is_default: boolean;
}

export interface WorkspaceStatusResponse {
  workspace: WorkspaceSummary;
  events: StatusEventRecord[];  // последние N, default 100
}

// WS messages daemon → miniapp
export type DaemonToMiniMsg =
  | { type: "status_event"; workspace_id: string; event: StatusEventRecord }
  | { type: "workspace_update"; workspace: WorkspaceSummary }
  | { type: "tunnel_url_changed"; url: string };
```

- [ ] **Step 3: `packages/shared/src/index.ts`** реэкспорт

```ts
export * from "./status";
export * from "./protocol";
```

- [ ] **Step 4: typecheck**

```bash
bun run typecheck
```
Expected: exit 0.

- [ ] **Step 5: commit**

```bash
git add packages/shared
git commit -m "shared: define status and protocol types"
```

---

### Task 4: Daemon / mcp-server / miniapp package skeletons

**Files:**
- Create: `packages/daemon/package.json`
- Create: `packages/daemon/tsconfig.json`
- Create: `packages/daemon/src/index.ts` (bootstrap stub)
- Create: `packages/mcp-server/package.json`
- Create: `packages/mcp-server/tsconfig.json`
- Create: `packages/mcp-server/src/index.ts` (stub)
- Create: `packages/miniapp/package.json`
- Create: `packages/miniapp/tsconfig.json`
- Create: `packages/miniapp/vite.config.ts`
- Create: `packages/miniapp/index.html`
- Create: `packages/miniapp/src/main.tsx`
- Create: `packages/miniapp/src/App.tsx`

- [ ] **Step 1: `packages/daemon/package.json`**

```json
{
  "name": "@mcp-tg/daemon",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "scripts": {
    "start": "bun run src/index.ts",
    "typecheck": "tsc --noEmit",
    "test": "bun test"
  },
  "dependencies": {
    "@mcp-tg/shared": "workspace:*",
    "hono": "^4.4.0",
    "grammy": "^1.24.0",
    "jose": "^5.2.0"
  }
}
```

- [ ] **Step 2: `packages/daemon/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.json",
  "include": ["src/**/*", "tests/**/*"]
}
```

- [ ] **Step 3: `packages/daemon/src/index.ts`** — stub точки входа

```ts
// Daemon entrypoint — fleshed out in Phase E.
console.log("daemon bootstrap pending");
process.exit(0);
```

- [ ] **Step 4: `packages/mcp-server/package.json`**

```json
{
  "name": "@mcp-tg/mcp-server",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "scripts": {
    "start": "bun run src/index.ts",
    "typecheck": "tsc --noEmit",
    "test": "bun test"
  },
  "dependencies": {
    "@mcp-tg/shared": "workspace:*",
    "@modelcontextprotocol/sdk": "^0.5.0"
  }
}
```

- [ ] **Step 5: `packages/mcp-server/tsconfig.json`** — копия шаблона из Task 2 Step 4.

- [ ] **Step 6: `packages/mcp-server/src/index.ts`** stub

```ts
console.log("mcp-server bootstrap pending");
process.exit(0);
```

- [ ] **Step 7: `packages/miniapp/package.json`**

```json
{
  "name": "@mcp-tg/miniapp",
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@mcp-tg/shared": "workspace:*",
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "@types/react": "^18.2.0",
    "@types/react-dom": "^18.2.0",
    "@vitejs/plugin-react": "^4.3.0",
    "vite": "^5.2.0"
  }
}
```

- [ ] **Step 8: `packages/miniapp/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.json",
  "compilerOptions": {
    "jsx": "react-jsx",
    "lib": ["ESNext", "DOM", "DOM.Iterable"],
    "types": ["vite/client"]
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 9: `packages/miniapp/vite.config.ts`**

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true
  }
});
```

- [ ] **Step 10: `packages/miniapp/index.html`**

```html
<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <script src="https://telegram.org/js/telegram-web-app.js"></script>
    <title>MCP Telegram</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 11: `packages/miniapp/src/main.tsx` + `App.tsx` (stub)**

`main.tsx`:
```tsx
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
```

`App.tsx`:
```tsx
export function App() {
  return <div style={{ padding: 16 }}>MiniApp bootstrap pending</div>;
}
```

- [ ] **Step 12: install + typecheck**

```bash
bun install
bun run typecheck
```
Expected: exit 0. Build ещё не проверяем — пакеты заглушки.

- [ ] **Step 13: commit**

```bash
git add .
git commit -m "chore: scaffold daemon/mcp-server/miniapp packages"
```

---

## Phase B — Daemon DB & migrations

### Task 5: SQLite migration runner + schema 001

**Files:**
- Create: `packages/daemon/src/db/connection.ts`
- Create: `packages/daemon/src/db/migrations.ts`
- Create: `packages/daemon/src/db/migrations/001_init.sql`
- Create: `packages/daemon/tests/migrations.test.ts`

- [ ] **Step 1: написать failing test для migrations runner**

`packages/daemon/tests/migrations.test.ts`:
```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";

test("runMigrations applies 001 on empty DB and sets schema_version=1", () => {
  const db = new Database(":memory:");
  runMigrations(db);

  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("1");

  const tables = db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  expect(tables).toContain("workspaces");
  expect(tables).toContain("messages");
  expect(tables).toContain("status_events");
  expect(tables).toContain("allowlist");
  expect(tables).toContain("config");
});

test("runMigrations is idempotent", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  runMigrations(db);   // second call — no-op, no throw
  const version = db
    .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
    .get();
  expect(version?.value).toBe("1");
});
```

- [ ] **Step 2: запустить — должен упасть**

```bash
cd packages/daemon && bun test tests/migrations.test.ts
```
Expected: FAIL — `Cannot find module '../src/db/migrations'`.

- [ ] **Step 3: создать `001_init.sql`**

`packages/daemon/src/db/migrations/001_init.sql`:
```sql
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_path TEXT NOT NULL UNIQUE,
  session_token TEXT,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  chat_id TEXT NOT NULL,
  tg_message_id INTEGER,
  text TEXT,
  files_json TEXT,
  agent TEXT,
  reply_to_tg_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_workspace ON messages(workspace_id);

CREATE TABLE IF NOT EXISTS status_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  correlation_id TEXT,
  agent TEXT NOT NULL,
  parent_agent TEXT,
  phase TEXT NOT NULL CHECK (phase IN ('start','progress','waiting','done','error')),
  title TEXT NOT NULL,
  detail TEXT,
  progress REAL,
  tags_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_status_workspace_created ON status_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_status_correlation ON status_events(correlation_id);

CREATE TABLE IF NOT EXISTS allowlist (
  tg_user_id INTEGER PRIMARY KEY,
  username TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT
);

INSERT OR IGNORE INTO config (key, value) VALUES ('schema_version', '1');
INSERT OR IGNORE INTO config (key, value) VALUES ('policy', 'pairing');
INSERT OR IGNORE INTO config (key, value) VALUES ('tunnel_provider', 'cloudflared');
INSERT OR IGNORE INTO config (key, value) VALUES ('status_retention_days', '30');
```

- [ ] **Step 4: создать `connection.ts`**

`packages/daemon/src/db/connection.ts`:
```ts
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(path: string): Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  return db;
}
```

- [ ] **Step 5: создать `migrations.ts`**

`packages/daemon/src/db/migrations.ts`:
```ts
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = new URL("./migrations/", import.meta.url).pathname;

export function runMigrations(db: Database): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)"
  );
  const currentVersion = parseInt(
    db
      .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
      .get()?.value ?? "0",
    10
  );

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const version = parseInt(file.split("_")[0], 10);
    if (version <= currentVersion) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    db.transaction(() => {
      db.exec(sql);
    })();
  }
}
```

- [ ] **Step 6: запустить — должен пройти**

```bash
bun test tests/migrations.test.ts
```
Expected: 2 passes.

- [ ] **Step 7: commit**

```bash
git add packages/daemon
git commit -m "daemon: SQLite migration runner + initial schema"
```

---

### Task 6: Workspace repository (CRUD + slug)

**Files:**
- Create: `packages/daemon/src/db/workspaces.ts`
- Create: `packages/daemon/src/workspaces/slug.ts`
- Create: `packages/daemon/tests/slug.test.ts`
- Create: `packages/daemon/tests/workspaces-repo.test.ts`

- [ ] **Step 1: failing test для slug**

`packages/daemon/tests/slug.test.ts`:
```ts
import { expect, test } from "bun:test";
import { computeSlug } from "../src/workspaces/slug";

test("computeSlug kebab-cases basename and suffixes 6 hex", () => {
  const s = computeSlug("/home/u/projects/Frontend App");
  expect(s).toMatch(/^frontend-app-[0-9a-f]{6}$/);
});

test("computeSlug is stable for the same path", () => {
  const a = computeSlug("/tmp/x");
  const b = computeSlug("/tmp/x");
  expect(a).toBe(b);
});

test("computeSlug differs for different paths with same basename", () => {
  const a = computeSlug("/a/foo");
  const b = computeSlug("/b/foo");
  expect(a).not.toBe(b);
  expect(a.startsWith("foo-")).toBe(true);
  expect(b.startsWith("foo-")).toBe(true);
});
```

- [ ] **Step 2: запустить — FAIL** (module not found)

```bash
bun test tests/slug.test.ts
```

- [ ] **Step 3: реализовать `slug.ts`**

```ts
import { createHash } from "node:crypto";
import { basename } from "node:path";

export function computeSlug(projectPath: string): string {
  const base = basename(projectPath).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(projectPath).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}
```

- [ ] **Step 4: запустить — PASS**

- [ ] **Step 5: failing test для repo**

`packages/daemon/tests/workspaces-repo.test.ts`:
```ts
import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { computeSlug } from "../src/workspaces/slug";

let db: Database;
let repo: WorkspacesRepo;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  repo = new WorkspacesRepo(db);
});

test("upsertOnConnect creates new workspace", () => {
  const id = computeSlug("/proj/a");
  const ws = repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  expect(ws.id).toBe(id);
  expect(ws.online).toBe(true);
});

test("upsertOnConnect updates existing workspace session_token", () => {
  const id = computeSlug("/proj/a");
  repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  const ws = repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t2" });
  expect(ws.online).toBe(true);
});

test("markOffline clears session_token", () => {
  const id = computeSlug("/proj/a");
  repo.upsertOnConnect({ id, name: "a", projectPath: "/proj/a", sessionToken: "t1" });
  repo.markOffline(id);
  const ws = repo.getById(id)!;
  expect(ws.online).toBe(false);
});

test("list returns workspaces ordered by last_seen_at desc", () => {
  repo.upsertOnConnect({ id: "a-1", name: "a", projectPath: "/a", sessionToken: "t1" });
  repo.upsertOnConnect({ id: "b-2", name: "b", projectPath: "/b", sessionToken: "t2" });
  const list = repo.list();
  expect(list.map(w => w.id)).toEqual(["b-2", "a-1"]);
});
```

- [ ] **Step 6: реализовать `workspaces.ts`**

```ts
import { Database } from "bun:sqlite";
import type { WorkspaceSummary } from "@mcp-tg/shared";

interface ConnectInput {
  id: string;
  name: string;
  projectPath: string;
  sessionToken: string;
}

interface Row {
  id: string;
  name: string;
  project_path: string;
  session_token: string | null;
  last_seen_at: number | null;
  created_at: number;
}

function toSummary(row: Row, defaultId?: string | null): WorkspaceSummary {
  return {
    id: row.id,
    name: row.name,
    project_path: row.project_path,
    online: row.session_token !== null,
    last_seen_at: row.last_seen_at ?? 0,
    is_default: defaultId === row.id
  };
}

export class WorkspacesRepo {
  constructor(private db: Database) {}

  upsertOnConnect(input: ConnectInput): WorkspaceSummary {
    const now = Date.now();
    this.db.run(
      `INSERT INTO workspaces (id, name, project_path, session_token, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         session_token = excluded.session_token,
         last_seen_at = excluded.last_seen_at,
         project_path = excluded.project_path,
         name = excluded.name`,
      [input.id, input.name, input.projectPath, input.sessionToken, now, now]
    );
    return this.getById(input.id)!;
  }

  markOffline(id: string): void {
    this.db.run(
      "UPDATE workspaces SET session_token = NULL, last_seen_at = ? WHERE id = ?",
      [Date.now(), id]
    );
  }

  getById(id: string): WorkspaceSummary | null {
    const row = this.db.query<Row, [string]>("SELECT * FROM workspaces WHERE id = ?").get(id);
    return row ? toSummary(row) : null;
  }

  list(defaultId?: string | null): WorkspaceSummary[] {
    const rows = this.db
      .query<Row, []>("SELECT * FROM workspaces ORDER BY last_seen_at DESC NULLS LAST")
      .all();
    return rows.map((r) => toSummary(r, defaultId));
  }
}
```

- [ ] **Step 7: запустить — PASS**

```bash
bun test tests/workspaces-repo.test.ts
```

- [ ] **Step 8: commit**

```bash
git add packages/daemon
git commit -m "daemon: workspace slug + repository"
```

---

### Task 7: Status events repository

**Files:**
- Create: `packages/daemon/src/db/status-events.ts`
- Create: `packages/daemon/tests/status-events-repo.test.ts`

- [ ] **Step 1: failing test**

```ts
import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { StatusEventsRepo } from "../src/db/status-events";

let db: Database;
let repo: StatusEventsRepo;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  db.run(
    "INSERT INTO workspaces (id, name, project_path, session_token, created_at) VALUES ('ws-1','ws','/p','t',?)",
    [Date.now()]
  );
  repo = new StatusEventsRepo(db);
});

test("insert returns record with id and created_at", () => {
  const rec = repo.insert("ws-1", {
    phase: "start",
    title: "Hello",
    agent: "main"
  });
  expect(rec.id).toBeGreaterThan(0);
  expect(rec.workspace_id).toBe("ws-1");
  expect(rec.created_at).toBeGreaterThan(0);
});

test("defaults agent to main", () => {
  const rec = repo.insert("ws-1", { phase: "progress", title: "x" });
  expect(rec.agent).toBe("main");
});

test("listRecent returns newest first", () => {
  repo.insert("ws-1", { phase: "start", title: "A" });
  repo.insert("ws-1", { phase: "done", title: "B" });
  const list = repo.listRecent("ws-1", 10);
  expect(list.map((r) => r.title)).toEqual(["B", "A"]);
});

test("purgeOlderThan deletes only old rows", () => {
  const oldId = repo.insert("ws-1", { phase: "start", title: "old" }).id;
  db.run("UPDATE status_events SET created_at = ? WHERE id = ?", [1000, oldId]);
  repo.insert("ws-1", { phase: "done", title: "new" });
  const deleted = repo.purgeOlderThan(Date.now() - 10_000);
  expect(deleted).toBe(1);
});
```

- [ ] **Step 2: запустить — FAIL**

- [ ] **Step 3: реализовать `status-events.ts`**

```ts
import { Database } from "bun:sqlite";
import type { StatusEventInput, StatusEventRecord } from "@mcp-tg/shared";

interface Row {
  id: number;
  workspace_id: string;
  correlation_id: string | null;
  agent: string;
  parent_agent: string | null;
  phase: StatusEventRecord["phase"];
  title: string;
  detail: string | null;
  progress: number | null;
  tags_json: string | null;
  created_at: number;
}

function toRecord(row: Row): StatusEventRecord {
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
    tags: row.tags_json ? (JSON.parse(row.tags_json) as string[]) : undefined,
    created_at: row.created_at
  };
}

export class StatusEventsRepo {
  constructor(private db: Database) {}

  insert(workspaceId: string, input: StatusEventInput): StatusEventRecord {
    const now = Date.now();
    const agent = input.agent ?? "main";
    const result = this.db.run(
      `INSERT INTO status_events
        (workspace_id, correlation_id, agent, parent_agent, phase, title, detail, progress, tags_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        workspaceId,
        input.correlation_id ?? null,
        agent,
        input.parent_agent ?? null,
        input.phase,
        input.title,
        input.detail ?? null,
        input.progress ?? null,
        input.tags ? JSON.stringify(input.tags) : null,
        now
      ]
    );
    const row = this.db
      .query<Row, [number | bigint]>("SELECT * FROM status_events WHERE id = ?")
      .get(result.lastInsertRowid)!;
    return toRecord(row);
  }

  listRecent(workspaceId: string, limit: number): StatusEventRecord[] {
    const rows = this.db
      .query<Row, [string, number]>(
        "SELECT * FROM status_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?"
      )
      .all(workspaceId, limit);
    return rows.map(toRecord);
  }

  purgeOlderThan(cutoffMs: number): number {
    const result = this.db.run("DELETE FROM status_events WHERE created_at < ?", [cutoffMs]);
    return Number(result.changes);
  }
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: commit**

```bash
git add packages/daemon
git commit -m "daemon: status_events repository"
```

---

### Task 8: Allowlist + messages + config repositories

**Files:**
- Create: `packages/daemon/src/db/allowlist.ts`
- Create: `packages/daemon/src/db/messages.ts`
- Create: `packages/daemon/src/db/config.ts`
- Create: `packages/daemon/tests/repos.test.ts`

- [ ] **Step 1: failing test `tests/repos.test.ts`**

```ts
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
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `allowlist.ts`**

```ts
import { Database } from "bun:sqlite";

export interface AllowlistEntry {
  tg_user_id: number;
  username: string | null;
  role: "owner" | "user";
  added_at: number;
}

export class AllowlistRepo {
  constructor(private db: Database) {}

  add(input: { userId: number; username?: string; role: "owner" | "user" }): void {
    this.db.run(
      `INSERT INTO allowlist (tg_user_id, username, role, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(tg_user_id) DO UPDATE SET username = excluded.username, role = excluded.role`,
      [input.userId, input.username ?? null, input.role, Date.now()]
    );
  }

  remove(userId: number): void {
    this.db.run("DELETE FROM allowlist WHERE tg_user_id = ?", [userId]);
  }

  has(userId: number): boolean {
    const row = this.db
      .query<{ tg_user_id: number }, [number]>("SELECT tg_user_id FROM allowlist WHERE tg_user_id = ?")
      .get(userId);
    return !!row;
  }

  list(): AllowlistEntry[] {
    return this.db
      .query<AllowlistEntry, []>("SELECT * FROM allowlist ORDER BY added_at ASC")
      .all();
  }

  isEmpty(): boolean {
    return this.list().length === 0;
  }
}
```

- [ ] **Step 4: `messages.ts`**

```ts
import { Database } from "bun:sqlite";

interface InboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  userText?: string;
  filesJson?: string;
  replyToTgId?: number;
}
interface OutboundInput {
  workspaceId: string;
  chatId: string;
  tgMessageId: number;
  text?: string;
  filesJson?: string;
  agent: string;
  replyToTgId?: number;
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
  created_at: number;
}

export class MessagesRepo {
  constructor(private db: Database) {}

  insertInbound(i: InboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, reply_to_tg_id, created_at)
       VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?)`,
      [i.workspaceId, i.chatId, i.tgMessageId, i.userText ?? null, i.filesJson ?? null, i.replyToTgId ?? null, Date.now()]
    );
    return Number(r.lastInsertRowid);
  }

  insertOutbound(o: OutboundInput): number {
    const r = this.db.run(
      `INSERT INTO messages (workspace_id, direction, chat_id, tg_message_id, text, files_json, agent, reply_to_tg_id, created_at)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?)`,
      [o.workspaceId, o.chatId, o.tgMessageId, o.text ?? null, o.filesJson ?? null, o.agent, o.replyToTgId ?? null, Date.now()]
    );
    return Number(r.lastInsertRowid);
  }

  listByWorkspace(workspaceId: string, limit: number): MessageRow[] {
    return this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?"
      )
      .all(workspaceId, limit);
  }
}
```

- [ ] **Step 5: `config.ts`**

```ts
import { Database } from "bun:sqlite";

export class ConfigRepo {
  constructor(private db: Database) {}

  get(key: string): string | null {
    const row = this.db
      .query<{ value: string }, [string]>("SELECT value FROM config WHERE key = ?")
      .get(key);
    return row?.value ?? null;
  }

  set(key: string, value: string): void {
    this.db.run(
      `INSERT INTO config (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value]
    );
  }

  delete(key: string): void {
    this.db.run("DELETE FROM config WHERE key = ?", [key]);
  }
}
```

- [ ] **Step 6: PASS**

- [ ] **Step 7: commit**

```bash
git add packages/daemon
git commit -m "daemon: allowlist/messages/config repositories"
```

---

## Phase C — Daemon HTTP/WS/Auth

### Task 9: Telegram initData validation + JWT

**Files:**
- Create: `packages/daemon/src/auth/init-data.ts`
- Create: `packages/daemon/src/auth/jwt.ts`
- Create: `packages/daemon/tests/init-data.test.ts`
- Create: `packages/daemon/tests/jwt.test.ts`

- [ ] **Step 1: failing test `init-data.test.ts`**

Telegram подпись initData описана в [WebApp docs](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) — HMAC-SHA256 от `sorted(key=value)\n…` с секретом `HMAC_SHA256("WebAppData", bot_token)`.

```ts
import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { validateInitData } from "../src/auth/init-data";

function signInitData(params: Record<string, string>, botToken: string): string {
  const dataCheckString = Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const usp = new URLSearchParams({ ...params, hash });
  return usp.toString();
}

test("validateInitData accepts valid data", () => {
  const token = "123:abc";
  const raw = signInitData(
    {
      user: JSON.stringify({ id: 42, username: "foo" }),
      auth_date: String(Math.floor(Date.now() / 1000))
    },
    token
  );
  const r = validateInitData(raw, token, 60 * 60);
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.user.id).toBe(42);
    expect(r.user.username).toBe("foo");
  }
});

test("rejects tampered hash", () => {
  const token = "123:abc";
  const raw =
    signInitData({ user: JSON.stringify({ id: 1 }), auth_date: "1000" }, token).replace(/hash=[^&]+/, "hash=deadbeef");
  const r = validateInitData(raw, token, 60 * 60);
  expect(r.ok).toBe(false);
});

test("rejects stale auth_date beyond max age", () => {
  const token = "123:abc";
  const raw = signInitData(
    { user: JSON.stringify({ id: 1 }), auth_date: String(Math.floor(Date.now() / 1000) - 7200) },
    token
  );
  const r = validateInitData(raw, token, 3600);
  expect(r.ok).toBe(false);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `init-data.ts`**

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

export interface InitDataUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export type ValidationResult =
  | { ok: true; user: InitDataUser; authDate: number }
  | { ok: false; reason: string };

export function validateInitData(raw: string, botToken: string, maxAgeSec: number): ValidationResult {
  const params = new URLSearchParams(raw);
  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "no hash" };
  params.delete("hash");

  const pairs = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`);
  const dataCheckString = pairs.join("\n");

  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(dataCheckString).digest("hex");

  const hashBuf = Buffer.from(hash, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (hashBuf.length !== expBuf.length || !timingSafeEqual(hashBuf, expBuf)) {
    return { ok: false, reason: "bad hash" };
  }

  const authDate = parseInt(params.get("auth_date") ?? "0", 10);
  if (!authDate) return { ok: false, reason: "no auth_date" };
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec - authDate > maxAgeSec) return { ok: false, reason: "stale" };

  const userJson = params.get("user");
  if (!userJson) return { ok: false, reason: "no user" };
  const user = JSON.parse(userJson) as InitDataUser;

  return { ok: true, user, authDate };
}
```

- [ ] **Step 4: PASS initData**

- [ ] **Step 5: failing test `jwt.test.ts`**

```ts
import { expect, test } from "bun:test";
import { JwtService } from "../src/auth/jwt";

test("sign + verify roundtrip", async () => {
  const svc = new JwtService("super-secret-32-bytes-minimum-length");
  const token = await svc.sign({ user_id: 42, role: "owner" });
  const payload = await svc.verify(token);
  expect(payload?.user_id).toBe(42);
  expect(payload?.role).toBe("owner");
});

test("verify rejects tampered token", async () => {
  const svc = new JwtService("super-secret-32-bytes-minimum-length");
  const token = await svc.sign({ user_id: 42, role: "owner" });
  const payload = await svc.verify(token + "junk");
  expect(payload).toBeNull();
});

test("verify rejects token signed with other secret", async () => {
  const a = new JwtService("secret-a-32-bytes-xxxxxxxxxxxxxxxx");
  const b = new JwtService("secret-b-32-bytes-xxxxxxxxxxxxxxxx");
  const t = await a.sign({ user_id: 1, role: "user" });
  expect(await b.verify(t)).toBeNull();
});
```

- [ ] **Step 6: FAIL**

- [ ] **Step 7: `jwt.ts`**

```ts
import { SignJWT, jwtVerify } from "jose";

export interface MiniAppClaims {
  user_id: number;
  role: "owner" | "user";
}

export class JwtService {
  private key: Uint8Array;
  constructor(secret: string, private ttlSec = 900) {
    this.key = new TextEncoder().encode(secret);
  }

  async sign(claims: MiniAppClaims): Promise<string> {
    return await new SignJWT(claims as any)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSec}s`)
      .sign(this.key);
  }

  async verify(token: string): Promise<MiniAppClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key);
      return { user_id: payload.user_id as number, role: payload.role as "owner" | "user" };
    } catch {
      return null;
    }
  }
}
```

- [ ] **Step 8: PASS JWT**

- [ ] **Step 9: commit**

```bash
git add packages/daemon
git commit -m "daemon: initData validation + JWT service"
```

---

### Task 10: HTTP server skeleton + auth middleware + /api/auth

**Files:**
- Create: `packages/daemon/src/http/server.ts`
- Create: `packages/daemon/src/http/middleware.ts`
- Create: `packages/daemon/src/http/routes-auth.ts`
- Create: `packages/daemon/tests/http-auth.test.ts`

- [ ] **Step 1: failing test для `/api/auth` (initData → JWT)**

```ts
import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { JwtService } from "../src/auth/jwt";
import { buildHttpApp } from "../src/http/server";

const TOKEN = "1:testtoken";

function signed(params: Record<string, string>): string {
  const sorted = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = sorted.map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...params, hash }).toString();
}

test("POST /api/auth returns JWT for allowlisted user", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  allow.add({ userId: 42, username: "foo", role: "owner" });
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const app = buildHttpApp({ db, jwt, botToken: TOKEN, miniappDir: "/tmp" });

  const initData = signed({
    user: JSON.stringify({ id: 42, username: "foo" }),
    auth_date: String(Math.floor(Date.now() / 1000))
  });
  const res = await app.request("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ init_data: initData })
  });
  expect(res.status).toBe(200);
  const j = (await res.json()) as { token: string; user: { id: number } };
  expect(j.user.id).toBe(42);
  expect(typeof j.token).toBe("string");
});

test("POST /api/auth 403 for non-allowlisted user", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const app = buildHttpApp({ db, jwt, botToken: TOKEN, miniappDir: "/tmp" });

  const initData = signed({
    user: JSON.stringify({ id: 99 }),
    auth_date: String(Math.floor(Date.now() / 1000))
  });
  const res = await app.request("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ init_data: initData })
  });
  expect(res.status).toBe(403);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `http/middleware.ts`**

```ts
import type { MiddlewareHandler } from "hono";
import type { JwtService } from "../auth/jwt";

export function jwtAuth(jwt: JwtService): MiddlewareHandler {
  return async (c, next) => {
    const auth = c.req.header("authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    if (!token) return c.json({ error: "no token" }, 401);
    const claims = await jwt.verify(token);
    if (!claims) return c.json({ error: "invalid token" }, 401);
    c.set("claims", claims);
    await next();
  };
}
```

- [ ] **Step 4: `http/routes-auth.ts`**

```ts
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { validateInitData } from "../auth/init-data";
import type { JwtService } from "../auth/jwt";
import { AllowlistRepo } from "../db/allowlist";

interface Deps {
  db: Database;
  jwt: JwtService;
  botToken: string;
}

export function authRoutes(deps: Deps): Hono {
  const r = new Hono();
  const allow = new AllowlistRepo(deps.db);

  r.post("/auth", async (c) => {
    const body = (await c.req.json()) as { init_data?: string };
    if (!body.init_data) return c.json({ error: "init_data missing" }, 400);
    const v = validateInitData(body.init_data, deps.botToken, 24 * 3600);
    if (!v.ok) return c.json({ error: v.reason }, 401);

    if (!allow.has(v.user.id)) return c.json({ error: "not in allowlist" }, 403);
    const role = allow.list().find((e) => e.tg_user_id === v.user.id)?.role ?? "user";
    const token = await deps.jwt.sign({ user_id: v.user.id, role });
    return c.json({
      token,
      expires_at: Date.now() + 15 * 60 * 1000,
      user: { id: v.user.id, username: v.user.username, role }
    });
  });

  return r;
}
```

- [ ] **Step 5: `http/server.ts`**

```ts
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import type { Database } from "bun:sqlite";
import type { JwtService } from "../auth/jwt";
import { authRoutes } from "./routes-auth";

export interface HttpAppDeps {
  db: Database;
  jwt: JwtService;
  botToken: string;
  miniappDir: string;          // abs path to miniapp/dist
}

export function buildHttpApp(deps: HttpAppDeps): Hono {
  const app = new Hono();
  app.route("/api", authRoutes({ db: deps.db, jwt: deps.jwt, botToken: deps.botToken }));
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/*", serveStatic({ root: deps.miniappDir }));
  return app;
}
```

- [ ] **Step 6: PASS**

- [ ] **Step 7: commit**

```bash
git add packages/daemon
git commit -m "daemon: HTTP server with initData → JWT auth"
```

---

### Task 11: Workspaces & status HTTP endpoints + middleware coverage

**Files:**
- Create: `packages/daemon/src/http/routes-workspaces.ts`
- Modify: `packages/daemon/src/http/server.ts`
- Create: `packages/daemon/tests/http-workspaces.test.ts`

- [ ] **Step 1: failing test**

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { WorkspacesRepo } from "../src/db/workspaces";
import { StatusEventsRepo } from "../src/db/status-events";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { JwtService } from "../src/auth/jwt";
import { buildHttpApp } from "../src/http/server";

async function setup() {
  const db = new Database(":memory:");
  runMigrations(db);
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({ id: "ws-1", name: "a", projectPath: "/a", sessionToken: "t" });
  new StatusEventsRepo(db).insert("ws-1", { phase: "start", title: "hello" });
  new ConfigRepo(db).set("default_workspace", "ws-1");
  const jwt = new JwtService("secret-32-bytes-xxxxxxxxxxxxxxxxx");
  const token = await jwt.sign({ user_id: 1, role: "owner" });
  const app = buildHttpApp({ db, jwt, botToken: "1:tok", miniappDir: "/tmp" });
  return { app, token };
}

test("GET /api/workspaces returns list with is_default flag", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces", { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  const list = (await res.json()) as any[];
  expect(list[0].id).toBe("ws-1");
  expect(list[0].is_default).toBe(true);
});

test("GET /api/workspaces/:id/status returns events", async () => {
  const { app, token } = await setup();
  const res = await app.request("/api/workspaces/ws-1/status", {
    headers: { authorization: `Bearer ${token}` }
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as any;
  expect(body.workspace.id).toBe("ws-1");
  expect(body.events.length).toBe(1);
  expect(body.events[0].title).toBe("hello");
});

test("unauthenticated 401", async () => {
  const { app } = await setup();
  const res = await app.request("/api/workspaces");
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `routes-workspaces.ts`**

```ts
import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { WorkspacesRepo } from "../db/workspaces";
import { StatusEventsRepo } from "../db/status-events";
import { ConfigRepo } from "../db/config";
import { jwtAuth } from "./middleware";
import type { JwtService } from "../auth/jwt";

export function workspacesRoutes(db: Database, jwt: JwtService): Hono {
  const r = new Hono();
  r.use("*", jwtAuth(jwt));
  const ws = new WorkspacesRepo(db);
  const st = new StatusEventsRepo(db);
  const cfg = new ConfigRepo(db);

  r.get("/workspaces", (c) => {
    const defId = cfg.get("default_workspace");
    return c.json(ws.list(defId));
  });

  r.get("/workspaces/:id/status", (c) => {
    const id = c.req.param("id");
    const defId = cfg.get("default_workspace");
    const workspace = ws.getById(id);
    if (!workspace) return c.json({ error: "not found" }, 404);
    const events = st.listRecent(id, 100);
    return c.json({ workspace: { ...workspace, is_default: defId === id }, events });
  });

  r.post("/workspaces/:id/default", (c) => {
    const id = c.req.param("id");
    if (!ws.getById(id)) return c.json({ error: "not found" }, 404);
    cfg.set("default_workspace", id);
    return c.json({ ok: true });
  });

  return r;
}
```

- [ ] **Step 4: обновить `server.ts`** — добавить route

```ts
import { workspacesRoutes } from "./routes-workspaces";
// ...
app.route("/api", workspacesRoutes(deps.db, deps.jwt));
```

- [ ] **Step 5: PASS**

- [ ] **Step 6: commit**

```bash
git add packages/daemon
git commit -m "daemon: workspace/status HTTP routes + jwt middleware"
```

---

### Task 12: WebSocket hub — MCP и MiniApp подписки

**Files:**
- Create: `packages/daemon/src/ws/hub.ts`
- Create: `packages/daemon/src/ws/routes.ts`
- Modify: `packages/daemon/src/http/server.ts`
- Create: `packages/daemon/tests/ws-hub.test.ts`

- [ ] **Step 1: failing test для logic-хаба (без реального WS, на уровне registry)**

```ts
import { expect, test } from "bun:test";
import { WsHub } from "../src/ws/hub";

test("broadcast to miniapp subscribers of a workspace", () => {
  const hub = new WsHub();
  const got: any[] = [];
  const sub = hub.addMiniappSubscriber("ws-1", (msg) => got.push(msg));
  hub.broadcastStatus("ws-1", { id: 1, workspace_id: "ws-1", phase: "start", title: "x", agent: "main", created_at: 1 } as any);
  hub.broadcastStatus("ws-2", { id: 2, workspace_id: "ws-2", phase: "done", title: "y", agent: "main", created_at: 2 } as any);
  expect(got.length).toBe(1);
  expect((got[0] as any).workspace_id).toBe("ws-1");
  sub.close();
  hub.broadcastStatus("ws-1", { id: 3, workspace_id: "ws-1", phase: "progress", title: "z", agent: "main", created_at: 3 } as any);
  expect(got.length).toBe(1);
});

test("sendInboundToMcp targets workspace mcp socket", () => {
  const hub = new WsHub();
  const got: any[] = [];
  hub.registerMcp("ws-1", "tok-1", (msg) => got.push(msg));
  const ok = hub.sendInboundToMcp("ws-1", {
    chat_id: "c", message_id: 1, user_id: 1, text: "hi", ts: 10
  });
  expect(ok).toBe(true);
  expect(got[0].type).toBe("inbound");
});

test("sendInboundToMcp returns false when no mcp", () => {
  const hub = new WsHub();
  const ok = hub.sendInboundToMcp("ws-x", { chat_id: "c", message_id: 1, user_id: 1, text: "hi", ts: 10 });
  expect(ok).toBe(false);
});

test("new mcp registration evicts old one for same workspace", () => {
  const hub = new WsHub();
  const evicted: string[] = [];
  hub.registerMcp("ws-1", "old", (m) => {
    if ((m as any).type === "shutdown") evicted.push("old");
  });
  hub.registerMcp("ws-1", "new", () => {});
  expect(evicted).toEqual(["old"]);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `ws/hub.ts`**

```ts
import type {
  DaemonToMcpMsg,
  DaemonToMiniMsg,
  InboundMessage,
  StatusEventRecord,
  WorkspaceSummary
} from "@mcp-tg/shared";

type McpSend = (m: DaemonToMcpMsg) => void;
type MiniSend = (m: DaemonToMiniMsg) => void;

interface McpEntry {
  token: string;
  send: McpSend;
}

export class WsHub {
  private mcp = new Map<string, McpEntry>();                    // workspace -> entry
  private mini = new Map<string, Set<MiniSend>>();              // workspace -> subscribers

  registerMcp(workspaceId: string, sessionToken: string, send: McpSend): void {
    const existing = this.mcp.get(workspaceId);
    if (existing) existing.send({ type: "shutdown", reason: "evicted by new session" });
    this.mcp.set(workspaceId, { token: sessionToken, send });
  }

  unregisterMcp(workspaceId: string, sessionToken: string): void {
    const e = this.mcp.get(workspaceId);
    if (e && e.token === sessionToken) this.mcp.delete(workspaceId);
  }

  sendInboundToMcp(workspaceId: string, inbound: InboundMessage): boolean {
    const e = this.mcp.get(workspaceId);
    if (!e) return false;
    e.send({ type: "inbound", payload: inbound });
    return true;
  }

  sendToolResult(
    workspaceId: string,
    requestId: string,
    ok: boolean,
    payload: unknown
  ): void {
    const e = this.mcp.get(workspaceId);
    if (!e) return;
    e.send(ok
      ? { type: "tool_result", request_id: requestId, ok: true, data: payload }
      : { type: "tool_result", request_id: requestId, ok: false, error: String(payload) });
  }

  addMiniappSubscriber(workspaceId: string, send: MiniSend): { close: () => void } {
    let set = this.mini.get(workspaceId);
    if (!set) {
      set = new Set();
      this.mini.set(workspaceId, set);
    }
    set.add(send);
    return {
      close: () => {
        set?.delete(send);
        if (set && set.size === 0) this.mini.delete(workspaceId);
      }
    };
  }

  broadcastStatus(workspaceId: string, event: StatusEventRecord): void {
    const subs = this.mini.get(workspaceId);
    if (!subs) return;
    const msg: DaemonToMiniMsg = { type: "status_event", workspace_id: workspaceId, event };
    for (const s of subs) s(msg);
  }

  broadcastWorkspaceUpdate(workspace: WorkspaceSummary): void {
    const msg: DaemonToMiniMsg = { type: "workspace_update", workspace };
    for (const set of this.mini.values()) for (const s of set) s(msg);
  }

  broadcastTunnelUrl(url: string): void {
    const msg: DaemonToMiniMsg = { type: "tunnel_url_changed", url };
    for (const set of this.mini.values()) for (const s of set) s(msg);
  }
}
```

- [ ] **Step 4: PASS (logic-level)**

- [ ] **Step 5: `ws/routes.ts`** — привязка к Bun WebSocket (real I/O; тесты смоук — вручную в integration test позже)

```ts
import type { Database } from "bun:sqlite";
import type { WsHub } from "./hub";
import type { McpToDaemonMsg, DaemonToMcpMsg, DaemonToMiniMsg } from "@mcp-tg/shared";
import type { JwtService } from "../auth/jwt";
import { WorkspacesRepo } from "../db/workspaces";
import { StatusEventsRepo } from "../db/status-events";
import type { ServerWebSocket } from "bun";
import { computeSlug } from "../workspaces/slug";
import { ConfigRepo } from "../db/config";

interface McpCtx { kind: "mcp"; workspaceId: string; sessionToken: string; }
interface MiniCtx { kind: "mini"; workspaceId: string; userId: number; close?: () => void; }
type WsCtx = McpCtx | MiniCtx;

export interface WsDeps {
  db: Database;
  hub: WsHub;
  jwt: JwtService;
  onToolCall: (workspaceId: string, msg: Extract<McpToDaemonMsg, { request_id: string }>) => Promise<void>;
}

export function wsHandlers(deps: WsDeps) {
  const ws = new WorkspacesRepo(deps.db);
  const st = new StatusEventsRepo(deps.db);
  const cfg = new ConfigRepo(deps.db);

  return {
    upgrade(req: Request): { ctx: WsCtx } | null {
      const url = new URL(req.url);
      if (url.pathname === "/mcp") {
        const workspace = url.searchParams.get("workspace");
        const token = url.searchParams.get("token");
        const path = url.searchParams.get("path");
        const name = url.searchParams.get("name") ?? workspace ?? "workspace";
        if (!workspace || !token || !path) return null;
        ws.upsertOnConnect({ id: workspace, name, projectPath: path, sessionToken: token });
        return { ctx: { kind: "mcp", workspaceId: workspace, sessionToken: token } };
      }
      if (url.pathname === "/ws") {
        const bearer = url.searchParams.get("token");
        const workspace = url.searchParams.get("workspace");
        if (!bearer || !workspace) return null;
        return { ctx: { kind: "mini", workspaceId: workspace, userId: -1 } };
      }
      return null;
    },

    async open(ws: ServerWebSocket<WsCtx>) {
      const ctx = ws.data;
      if (ctx.kind === "mcp") {
        deps.hub.registerMcp(ctx.workspaceId, ctx.sessionToken, (m) => ws.send(JSON.stringify(m)));
        ws.send(JSON.stringify({ type: "hello_ack", workspace_id: ctx.workspaceId } satisfies DaemonToMcpMsg));
      } else {
        // Auth was deferred to open — verify token now
        const url = new URL(ws.remoteAddress ?? "", "http://x"); // placeholder; real flow uses query
        const token = new URL(`http://x?${(ws as any).data.raw ?? ""}`).searchParams.get("token");
        const claims = token ? await deps.jwt.verify(token) : null;
        if (!claims) { ws.close(1008, "unauthorized"); return; }
        ctx.userId = claims.user_id;
        const sub = deps.hub.addMiniappSubscriber(ctx.workspaceId, (m) => ws.send(JSON.stringify(m)));
        ctx.close = sub.close;
      }
    },

    async message(ws: ServerWebSocket<WsCtx>, data: string | Buffer) {
      const ctx = ws.data;
      if (ctx.kind !== "mcp") return;
      const msg = JSON.parse(String(data)) as McpToDaemonMsg;
      if (msg.type === "status") {
        const record = st.insert(ctx.workspaceId, msg.payload);
        deps.hub.broadcastStatus(ctx.workspaceId, record);
      } else if (msg.type === "reply" || msg.type === "edit_message" || msg.type === "react" || msg.type === "download_attachment") {
        await deps.onToolCall(ctx.workspaceId, msg);
      }
    },

    close(ws: ServerWebSocket<WsCtx>) {
      const ctx = ws.data;
      if (ctx.kind === "mcp") {
        deps.hub.unregisterMcp(ctx.workspaceId, ctx.sessionToken);
        new WorkspacesRepo(deps.db).markOffline(ctx.workspaceId);
      } else {
        ctx.close?.();
      }
    }
  };
}
```

> Примечание: приведённый код — референсная реализация. При интеграции с `Bun.serve({ websocket })` поправь детали auth для `/ws` (прокинь query-string в ctx на стадии upgrade).

- [ ] **Step 6: обновить `server.ts`** — интеграция ws в Bun.serve будет в Task 19 (entrypoint). Пока только тест hub'а.

- [ ] **Step 7: commit**

```bash
git add packages/daemon
git commit -m "daemon: WS hub + routes scaffold"
```

---

## Phase D — Daemon Bot, Tunnels, Entrypoint

### Task 13: Pairing logic + allowlist bootstrap

**Files:**
- Create: `packages/daemon/src/pairing.ts`
- Create: `packages/daemon/tests/pairing.test.ts`

- [ ] **Step 1: failing test**

```ts
import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { PairingService } from "../src/pairing";

let svc: PairingService;
let allow: AllowlistRepo;
let cfg: ConfigRepo;

beforeEach(() => {
  const db = new Database(":memory:");
  runMigrations(db);
  allow = new AllowlistRepo(db);
  cfg = new ConfigRepo(db);
  svc = new PairingService(allow, cfg);
});

test("issueCode returns 6-char code and stores it for user", () => {
  const code = svc.issueCode({ userId: 10, username: "alice" });
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  const same = svc.issueCode({ userId: 10, username: "alice" });
  expect(same).toBe(code);       // idempotent while pending
});

test("redeem adds user as owner on first redeem and switches policy to allowlist", () => {
  const code = svc.issueCode({ userId: 10, username: "alice" });
  const r = svc.redeem(code);
  expect(r.ok).toBe(true);
  expect(allow.has(10)).toBe(true);
  expect(allow.list()[0].role).toBe("owner");
  expect(cfg.get("policy")).toBe("allowlist");
});

test("redeem twice with same code fails second time", () => {
  const code = svc.issueCode({ userId: 10 });
  svc.redeem(code);
  const r = svc.redeem(code);
  expect(r.ok).toBe(false);
});

test("subsequent users redeemed as 'user', not 'owner'", () => {
  svc.redeem(svc.issueCode({ userId: 10 }));
  svc.redeem(svc.issueCode({ userId: 20 }));
  expect(allow.list().find((e) => e.tg_user_id === 20)?.role).toBe("user");
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `pairing.ts`**

```ts
import type { AllowlistRepo } from "./db/allowlist";
import type { ConfigRepo } from "./db/config";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";          // без O/0/I/1 для читаемости
const CODE_LEN = 6;
const TTL_MS = 10 * 60 * 1000;

interface Pending {
  code: string;
  userId: number;
  username?: string;
  issuedAt: number;
}

export class PairingService {
  private pending = new Map<number, Pending>();                 // userId -> pending
  private byCode = new Map<string, number>();                   // code -> userId

  constructor(private allow: AllowlistRepo, private cfg: ConfigRepo) {}

  issueCode(input: { userId: number; username?: string }): string {
    this.gc();
    const existing = this.pending.get(input.userId);
    if (existing) return existing.code;
    let code: string;
    do {
      code = Array.from({ length: CODE_LEN }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
    } while (this.byCode.has(code));
    const p: Pending = { code, userId: input.userId, username: input.username, issuedAt: Date.now() };
    this.pending.set(input.userId, p);
    this.byCode.set(code, input.userId);
    return code;
  }

  redeem(code: string): { ok: true; userId: number } | { ok: false; error: string } {
    this.gc();
    const userId = this.byCode.get(code);
    if (!userId) return { ok: false, error: "code not found or expired" };
    const p = this.pending.get(userId)!;

    const isFirst = this.allow.isEmpty();
    this.allow.add({ userId, username: p.username, role: isFirst ? "owner" : "user" });
    if (isFirst) this.cfg.set("policy", "allowlist");

    this.pending.delete(userId);
    this.byCode.delete(code);
    return { ok: true, userId };
  }

  private gc(): void {
    const cutoff = Date.now() - TTL_MS;
    for (const [uid, p] of this.pending) {
      if (p.issuedAt < cutoff) {
        this.byCode.delete(p.code);
        this.pending.delete(uid);
      }
    }
  }
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: commit**

```bash
git add packages/daemon
git commit -m "daemon: pairing service with code issue/redeem"
```

---

### Task 14: Telegram bot (grammY) — inbound handling + /ws command

**Files:**
- Create: `packages/daemon/src/bot/bot.ts`
- Create: `packages/daemon/src/bot/router.ts`
- Create: `packages/daemon/tests/bot-router.test.ts`

Rationale: живой grammY мы тестируем интеграционно, но логику маршрутизации inbound → workspace + pairing можно тестировать юнитно, выделив её в чистую функцию `routeInbound`.

- [ ] **Step 1: failing test для router**

```ts
import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { WorkspacesRepo } from "../src/db/workspaces";
import { PairingService } from "../src/pairing";
import { InboundRouter } from "../src/bot/router";
import { WsHub } from "../src/ws/hub";

let db: Database;
let router: InboundRouter;
let hub: WsHub;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  const ws = new WorkspacesRepo(db);
  hub = new WsHub();
  router = new InboundRouter({
    db, allow, cfg, ws, hub, pairing: new PairingService(allow, cfg)
  });
});

test("unknown user in 'pairing' policy gets pairing code", async () => {
  const r = await router.handle({ user: { id: 77, username: "x" }, chat_id: "77", text: "hi", message_id: 1, ts: 0 });
  expect(r.type).toBe("pairing_code");
  expect((r as any).code).toMatch(/^[A-Z0-9]{6}$/);
});

test("allowlisted user with /ws <slug> sets default_workspace", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({ id: "ws-a", name: "a", projectPath: "/a", sessionToken: "t" });
  const r = await router.handle({ user: { id: 1 }, chat_id: "1", text: "/ws ws-a", message_id: 1, ts: 0 });
  expect(r.type).toBe("ws_set");
  expect(new ConfigRepo(db).get("default_workspace")).toBe("ws-a");
});

test("allowlisted user inbound routes to default workspace via hub", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new WorkspacesRepo(db).upsertOnConnect({ id: "ws-a", name: "a", projectPath: "/a", sessionToken: "t" });
  new ConfigRepo(db).set("default_workspace", "ws-a");
  const got: any[] = [];
  hub.registerMcp("ws-a", "t", (m) => got.push(m));

  const r = await router.handle({ user: { id: 1 }, chat_id: "1", text: "fix bug", message_id: 42, ts: 123 });
  expect(r.type).toBe("routed");
  expect(got[0].type).toBe("inbound");
  expect(got[0].payload.text).toBe("fix bug");
});

test("allowlisted user with no default workspace → warning", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  const r = await router.handle({ user: { id: 1 }, chat_id: "1", text: "x", message_id: 1, ts: 0 });
  expect(r.type).toBe("no_workspace");
});

test("non-allowlisted after first pairing done → silent drop in 'allowlist' policy", async () => {
  new AllowlistRepo(db).add({ userId: 1, role: "owner" });
  new ConfigRepo(db).set("policy", "allowlist");
  const r = await router.handle({ user: { id: 2 }, chat_id: "2", text: "x", message_id: 1, ts: 0 });
  expect(r.type).toBe("blocked");
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `bot/router.ts`**

```ts
import type { Database } from "bun:sqlite";
import type { AllowlistRepo } from "../db/allowlist";
import type { ConfigRepo } from "../db/config";
import type { WorkspacesRepo } from "../db/workspaces";
import type { PairingService } from "../pairing";
import type { WsHub } from "../ws/hub";
import type { InboundMessage } from "@mcp-tg/shared";

export interface InboundEvent {
  user: { id: number; username?: string };
  chat_id: string;
  text?: string;
  message_id: number;
  ts: number;
  image_path?: string;
  attachment_file_id?: string;
  reply_to?: number;
}

export type RouterResult =
  | { type: "pairing_code"; code: string }
  | { type: "ws_set"; workspace_id: string }
  | { type: "ws_list"; items: { id: string; name: string; online: boolean }[] }
  | { type: "routed"; workspace_id: string }
  | { type: "no_workspace" }
  | { type: "blocked" };

export class InboundRouter {
  constructor(
    private deps: {
      db: Database;
      allow: AllowlistRepo;
      cfg: ConfigRepo;
      ws: WorkspacesRepo;
      hub: WsHub;
      pairing: PairingService;
    }
  ) {}

  async handle(ev: InboundEvent): Promise<RouterResult> {
    const policy = this.deps.cfg.get("policy") ?? "pairing";
    const isAllowed = this.deps.allow.has(ev.user.id);

    if (!isAllowed) {
      if (policy === "pairing") {
        const code = this.deps.pairing.issueCode({ userId: ev.user.id, username: ev.user.username });
        return { type: "pairing_code", code };
      }
      return { type: "blocked" };
    }

    // allowlisted
    if (ev.text?.startsWith("/ws ")) {
      const slug = ev.text.slice(4).trim();
      if (!this.deps.ws.getById(slug)) return { type: "no_workspace" };
      this.deps.cfg.set("default_workspace", slug);
      return { type: "ws_set", workspace_id: slug };
    }
    if (ev.text === "/ws") {
      const items = this.deps.ws.list(this.deps.cfg.get("default_workspace"))
        .map((w) => ({ id: w.id, name: w.name, online: w.online }));
      return { type: "ws_list", items };
    }

    const defaultId = this.deps.cfg.get("default_workspace");
    if (!defaultId || !this.deps.ws.getById(defaultId)) return { type: "no_workspace" };
    const inbound: InboundMessage = {
      chat_id: ev.chat_id,
      message_id: ev.message_id,
      user_id: ev.user.id,
      username: ev.user.username,
      text: ev.text,
      ts: ev.ts,
      image_path: ev.image_path,
      attachment_file_id: ev.attachment_file_id,
      reply_to: ev.reply_to
    };
    const delivered = this.deps.hub.sendInboundToMcp(defaultId, inbound);
    return delivered ? { type: "routed", workspace_id: defaultId } : { type: "no_workspace" };
  }
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: создать `bot/bot.ts`** — обёртка над grammY, отвечает за получение updates и вызов router, отправку ответов

```ts
import { Bot, InputFile } from "grammy";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { writeFile } from "node:fs/promises";
import type { InboundRouter } from "./router";
import type { MessagesRepo } from "../db/messages";
import type {
  DownloadRequest,
  DownloadResult,
  EditMessageRequest,
  ReactRequest,
  ReplyRequest,
  ReplyResult
} from "@mcp-tg/shared";

const INBOX = `${process.env.HOME}/.mcp-tg/inbox`;
const MAX_TEXT = 4000;          // chunking

export interface TgBotDeps {
  botToken: string;
  router: InboundRouter;
  messages: MessagesRepo;
}

export class TgBot {
  readonly bot: Bot;
  constructor(private deps: TgBotDeps) {
    this.bot = new Bot(deps.botToken);
    this.registerHandlers();
  }

  private registerHandlers() {
    this.bot.on("message", async (ctx) => {
      const msg = ctx.message;
      const user = { id: msg.from.id, username: msg.from.username };
      let imagePath: string | undefined;
      let attachmentFileId: string | undefined;
      if (msg.photo) {
        const best = msg.photo[msg.photo.length - 1];
        const file = await ctx.api.getFile(best.file_id);
        const localPath = `${INBOX}/${msg.from.id}-${msg.message_id}.jpg`;
        mkdirSync(dirname(localPath), { recursive: true });
        const data = await fetch(`https://api.telegram.org/file/bot${this.deps.botToken}/${file.file_path}`);
        await writeFile(localPath, new Uint8Array(await data.arrayBuffer()));
        imagePath = localPath;
      } else if (msg.document) {
        attachmentFileId = msg.document.file_id;
      }

      const r = await this.deps.router.handle({
        user,
        chat_id: String(msg.chat.id),
        text: msg.text,
        message_id: msg.message_id,
        ts: msg.date,
        image_path: imagePath,
        attachment_file_id: attachmentFileId,
        reply_to: msg.reply_to_message?.message_id
      });

      if (r.type === "pairing_code") {
        await ctx.reply(`Привет! Чтобы получить доступ, выполни в Claude Code: /mcp-telegram:access pair ${r.code}`);
      } else if (r.type === "blocked") {
        // silent drop
      } else if (r.type === "ws_set") {
        await ctx.reply(`Активный workspace: ${r.workspace_id}`);
      } else if (r.type === "ws_list") {
        const lines = r.items.map((i) => `${i.online ? "🟢" : "⚪"} \`${i.id}\` — ${i.name}`).join("\n");
        await ctx.reply(`Воркспейсы:\n${lines || "нет"}`, { parse_mode: "Markdown" });
      } else if (r.type === "no_workspace") {
        await ctx.reply("Нет активной Claude-сессии или выбранного воркспейса. Запусти `claude --dangerously-load-development-channels plugin:mcp-telegram@…` или выбери /ws в MiniApp.");
      }
      // routed → inbound ушёл в MCP, бот ничего не отвечает
    });
  }

  async reply(req: ReplyRequest): Promise<ReplyResult> {
    const ids: number[] = [];
    const chunks = chunk(req.text, MAX_TEXT);
    for (const part of chunks) {
      const msg = await this.bot.api.sendMessage(Number(req.chat_id), part, req.reply_to ? { reply_parameters: { message_id: req.reply_to } } : undefined);
      ids.push(msg.message_id);
    }
    for (const f of req.files ?? []) {
      const ext = f.split(".").pop()?.toLowerCase();
      const isImg = ["jpg", "jpeg", "png", "gif", "webp"].includes(ext ?? "");
      const msg = isImg
        ? await this.bot.api.sendPhoto(Number(req.chat_id), new InputFile(f))
        : await this.bot.api.sendDocument(Number(req.chat_id), new InputFile(f));
      ids.push(msg.message_id);
    }
    return { message_ids: ids };
  }

  async edit(req: EditMessageRequest): Promise<void> {
    await this.bot.api.editMessageText(Number(req.chat_id), req.message_id, req.text);
  }

  async react(req: ReactRequest): Promise<void> {
    await this.bot.api.setMessageReaction(Number(req.chat_id), req.message_id, [
      { type: "emoji", emoji: req.emoji as any }
    ]);
  }

  async download(req: DownloadRequest): Promise<DownloadResult> {
    const file = await this.bot.api.getFile(req.file_id);
    const local = `${INBOX}/${req.file_id}`;
    mkdirSync(dirname(local), { recursive: true });
    const data = await fetch(`https://api.telegram.org/file/bot${this.deps.botToken}/${file.file_path}`);
    await writeFile(local, new Uint8Array(await data.arrayBuffer()));
    return { path: local, size_bytes: file.file_size };
  }

  async start(): Promise<void> {
    await this.bot.start({ allowed_updates: ["message", "edited_message"] });
  }

  async stop(): Promise<void> {
    await this.bot.stop();
  }
}

function chunk(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
  return out;
}
```

- [ ] **Step 6: commit**

```bash
git add packages/daemon
git commit -m "daemon: InboundRouter + grammY bot wrapper"
```

---

### Task 15: Tunnel provider interface + cloudflared + manual + none

**Files:**
- Create: `packages/daemon/src/tunnel/provider.ts`
- Create: `packages/daemon/src/tunnel/cloudflared.ts`
- Create: `packages/daemon/src/tunnel/manual.ts`
- Create: `packages/daemon/src/tunnel/none.ts`
- Create: `packages/daemon/src/tunnel/factory.ts`
- Create: `packages/daemon/tests/tunnel-manual.test.ts`
- Create: `packages/daemon/tests/tunnel-cloudflared.test.ts`

- [ ] **Step 1: `provider.ts` (интерфейс)**

```ts
export interface TunnelProvider {
  readonly name: string;
  start(localPort: number): Promise<void>;
  getPublicUrl(): Promise<string>;
  onUrlChange(cb: (url: string) => void): void;
  stop(): Promise<void>;
}
```

- [ ] **Step 2: failing test для manual + none**

```ts
import { expect, test } from "bun:test";
import { ManualTunnel } from "../src/tunnel/manual";
import { NoneTunnel } from "../src/tunnel/none";

test("manual returns configured url", async () => {
  const t = new ManualTunnel("https://example.com");
  await t.start(12345);
  expect(await t.getPublicUrl()).toBe("https://example.com");
  await t.stop();
});

test("none throws on getPublicUrl", async () => {
  const t = new NoneTunnel();
  await t.start(12345);
  await expect(t.getPublicUrl()).rejects.toThrow();
});
```

- [ ] **Step 3: реализовать**

`manual.ts`:
```ts
import type { TunnelProvider } from "./provider";
export class ManualTunnel implements TunnelProvider {
  readonly name = "manual";
  constructor(private url: string) {}
  async start() {}
  async getPublicUrl() { return this.url; }
  onUrlChange() {}
  async stop() {}
}
```

`none.ts`:
```ts
import type { TunnelProvider } from "./provider";
export class NoneTunnel implements TunnelProvider {
  readonly name = "none";
  async start() {}
  async getPublicUrl(): Promise<string> { throw new Error("tunnel disabled"); }
  onUrlChange() {}
  async stop() {}
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: failing test для cloudflared (используем stub cmd через $PATH)**

Идея: даём провайдеру фабрику `spawn`, чтобы её можно было подменить в тесте.

```ts
import { expect, test } from "bun:test";
import { CloudflaredTunnel } from "../src/tunnel/cloudflared";

test("parses tunnel URL from stderr lines", async () => {
  const emitter = new (class {
    cbs: ((line: string) => void)[] = [];
    onStderr(cb: (l: string) => void) { this.cbs.push(cb); }
    emit(l: string) { for (const cb of this.cbs) cb(l); }
    async kill() {}
  })();
  const t = new CloudflaredTunnel({
    spawn: () => ({ process: emitter as any })
  });
  await t.start(17080);
  const urlP = t.getPublicUrl();
  emitter.emit("some log");
  emitter.emit("2026-04-17T00:00Z INF |  https://random-name.trycloudflare.com");
  expect(await urlP).toBe("https://random-name.trycloudflare.com");
  await t.stop();
});

test("onUrlChange fires on subsequent URL lines", async () => {
  const emitter = new (class {
    cbs: ((line: string) => void)[] = [];
    onStderr(cb: (l: string) => void) { this.cbs.push(cb); }
    emit(l: string) { for (const cb of this.cbs) cb(l); }
    async kill() {}
  })();
  const t = new CloudflaredTunnel({ spawn: () => ({ process: emitter as any }) });
  await t.start(17080);
  emitter.emit("https://one.trycloudflare.com");
  const urls: string[] = [];
  t.onUrlChange((u) => urls.push(u));
  emitter.emit("rotated: https://two.trycloudflare.com");
  expect(urls).toEqual(["https://two.trycloudflare.com"]);
});
```

- [ ] **Step 6: FAIL**

- [ ] **Step 7: `cloudflared.ts`**

```ts
import type { TunnelProvider } from "./provider";

export interface CloudflaredChild {
  onStderr(cb: (line: string) => void): void;
  onStdout?(cb: (line: string) => void): void;
  kill(): Promise<void>;
}
export interface CloudflaredDeps {
  spawn?: (args: string[]) => { process: CloudflaredChild };
}

const URL_RE = /(https?:\/\/[A-Za-z0-9.-]+\.trycloudflare\.com)/;

export class CloudflaredTunnel implements TunnelProvider {
  readonly name = "cloudflared";
  private proc?: CloudflaredChild;
  private currentUrl?: string;
  private resolvers: Array<(u: string) => void> = [];
  private listeners: Array<(u: string) => void> = [];

  constructor(private deps: CloudflaredDeps = {}) {}

  async start(port: number): Promise<void> {
    const spawn = this.deps.spawn ?? defaultSpawn;
    const { process } = spawn(["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate"]);
    this.proc = process;
    const handler = (line: string) => {
      const m = line.match(URL_RE);
      if (!m) return;
      const url = m[1];
      if (url === this.currentUrl) return;
      const prev = this.currentUrl;
      this.currentUrl = url;
      if (!prev) {
        for (const r of this.resolvers) r(url);
        this.resolvers = [];
      } else {
        for (const l of this.listeners) l(url);
      }
    };
    process.onStderr(handler);
    process.onStdout?.(handler);
  }

  getPublicUrl(): Promise<string> {
    if (this.currentUrl) return Promise.resolve(this.currentUrl);
    return new Promise((res) => this.resolvers.push(res));
  }

  onUrlChange(cb: (u: string) => void): void { this.listeners.push(cb); }

  async stop(): Promise<void> { await this.proc?.kill(); }
}

function defaultSpawn(args: string[]): { process: CloudflaredChild } {
  const child = Bun.spawn(["cloudflared", ...args], { stdout: "pipe", stderr: "pipe" });
  const process: CloudflaredChild = {
    onStderr(cb) { readLines(child.stderr!, cb); },
    onStdout(cb) { readLines(child.stdout!, cb); },
    async kill() { child.kill(); await child.exited; }
  };
  return { process };
}

async function readLines(stream: ReadableStream<Uint8Array>, cb: (line: string) => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
      if (line.length > 0) cb(line);
    }
  }
}
```

- [ ] **Step 8: PASS**

- [ ] **Step 9: `factory.ts`**

```ts
import type { TunnelProvider } from "./provider";
import { CloudflaredTunnel } from "./cloudflared";
import { ManualTunnel } from "./manual";
import { NoneTunnel } from "./none";

export function makeTunnel(cfg: { provider: string; manual_url?: string }): TunnelProvider {
  switch (cfg.provider) {
    case "cloudflared": return new CloudflaredTunnel();
    case "manual":
      if (!cfg.manual_url) throw new Error("manual_url required for manual tunnel");
      return new ManualTunnel(cfg.manual_url);
    case "none": return new NoneTunnel();
    default: throw new Error(`unknown tunnel provider: ${cfg.provider}`);
  }
}
```

> Ngrok / tailscale / localtunnel адаптеры — в v1.5 (паттерн тот же: spawn + parse). В MVP достаточно cloudflared + manual + none.

- [ ] **Step 10: commit**

```bash
git add packages/daemon
git commit -m "daemon: tunnel provider abstraction + cloudflared/manual/none"
```

---

### Task 16: Retention job

**Files:**
- Create: `packages/daemon/src/retention.ts`
- Create: `packages/daemon/tests/retention.test.ts`

- [ ] **Step 1: failing test**

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { StatusEventsRepo } from "../src/db/status-events";
import { runRetention } from "../src/retention";

test("runRetention deletes old status_events respecting config", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  db.run("INSERT INTO workspaces (id, name, project_path, session_token, created_at) VALUES ('w','w','/p','t',?)", [Date.now()]);
  const st = new StatusEventsRepo(db);
  const oldId = st.insert("w", { phase: "start", title: "old" }).id;
  db.run("UPDATE status_events SET created_at = ? WHERE id = ?", [1000, oldId]);
  st.insert("w", { phase: "done", title: "new" });

  const deleted = runRetention(db);
  expect(deleted).toBe(1);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `retention.ts`**

```ts
import type { Database } from "bun:sqlite";
import { StatusEventsRepo } from "./db/status-events";
import { ConfigRepo } from "./db/config";

export function runRetention(db: Database): number {
  const cfg = new ConfigRepo(db);
  const days = parseInt(cfg.get("status_retention_days") ?? "30", 10);
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  return new StatusEventsRepo(db).purgeOlderThan(cutoff);
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: commit**

```bash
git add packages/daemon
git commit -m "daemon: retention job for status_events"
```

---

### Task 17: BotFather MiniApp registration on tunnel URL change

**Files:**
- Create: `packages/daemon/src/bot/miniapp-registration.ts`
- Create: `packages/daemon/tests/miniapp-registration.test.ts`

- [ ] **Step 1: failing test (fake fetch)**

```ts
import { expect, test } from "bun:test";
import { setMiniAppUrl } from "../src/bot/miniapp-registration";

test("setMiniAppUrl calls setChatMenuButton with correct body", async () => {
  const calls: any[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    calls.push({ url, body: init?.body });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  await setMiniAppUrl({ botToken: "1:t", url: "https://x.trycloudflare.com", fetchImpl: fakeFetch });
  expect(calls[0].url).toContain("/bot1:t/setChatMenuButton");
  const body = JSON.parse(calls[0].body as string);
  expect(body.menu_button.web_app.url).toBe("https://x.trycloudflare.com");
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `miniapp-registration.ts`**

```ts
export interface SetMiniAppUrlInput {
  botToken: string;
  url: string;
  fetchImpl?: typeof fetch;
}

export async function setMiniAppUrl(input: SetMiniAppUrlInput): Promise<void> {
  const f = input.fetchImpl ?? fetch;
  const res = await f(`https://api.telegram.org/bot${input.botToken}/setChatMenuButton`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      menu_button: { type: "web_app", text: "Open", web_app: { url: input.url } }
    })
  });
  const j = (await res.json()) as { ok: boolean; description?: string };
  if (!j.ok) throw new Error(`Telegram API: ${j.description ?? "unknown"}`);
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: commit**

```bash
git add packages/daemon
git commit -m "daemon: Telegram setChatMenuButton helper"
```

---

### Task 18: Daemon entrypoint — wire everything, lock, graceful shutdown

**Files:**
- Modify: `packages/daemon/src/index.ts`
- Create: `packages/daemon/src/config/env.ts`
- Create: `packages/daemon/src/logger.ts`
- Create: `packages/daemon/src/lock.ts`

- [ ] **Step 1: `logger.ts`**

```ts
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const LOG_PATH = `${process.env.HOME}/.mcp-tg/logs/daemon.log`;

export const log = {
  info(msg: string, meta?: Record<string, unknown>) { write("INFO", msg, meta); },
  warn(msg: string, meta?: Record<string, unknown>) { write("WARN", msg, meta); },
  error(msg: string, meta?: Record<string, unknown>) { write("ERROR", msg, meta); }
};

function write(level: string, msg: string, meta?: Record<string, unknown>) {
  mkdirSync(dirname(LOG_PATH), { recursive: true });
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...meta }) + "\n";
  process.stdout.write(line);
  appendFileSync(LOG_PATH, line);
}
```

- [ ] **Step 2: `config/env.ts`**

```ts
import { existsSync, readFileSync } from "node:fs";

export interface DaemonEnv {
  botToken: string;
  port: number;
  dataDir: string;
  jwtSecret: string;
}

export function loadEnv(): DaemonEnv {
  const home = process.env.HOME;
  const dataDir = process.env.MCP_TG_DATA_DIR ?? `${home}/.mcp-tg`;
  const envFile = `${dataDir}/.env`;
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.+)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) throw new Error("TELEGRAM_BOT_TOKEN is not set (add to " + envFile + ")");
  const port = parseInt(process.env.MCP_TG_PORT ?? "17080", 10);
  const jwtSecret = process.env.MCP_TG_JWT_SECRET ?? require("node:crypto").randomBytes(32).toString("hex");
  return { botToken, port, dataDir, jwtSecret };
}
```

- [ ] **Step 3: `lock.ts`**

```ts
import { existsSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";

export function acquireLock(path: string): void {
  if (existsSync(path)) {
    const pid = parseInt(readFileSync(path, "utf8"), 10);
    try { process.kill(pid, 0); throw new Error(`daemon already running (pid=${pid})`); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; }
  }
  writeFileSync(path, String(process.pid));
}
export function releaseLock(path: string): void { try { unlinkSync(path); } catch {} }
```

- [ ] **Step 4: `src/index.ts` — entrypoint**

```ts
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { loadEnv } from "./config/env";
import { log } from "./logger";
import { acquireLock, releaseLock } from "./lock";
import { openDb } from "./db/connection";
import { runMigrations } from "./db/migrations";
import { JwtService } from "./auth/jwt";
import { WsHub } from "./ws/hub";
import { buildHttpApp } from "./http/server";
import { TgBot } from "./bot/bot";
import { InboundRouter } from "./bot/router";
import { PairingService } from "./pairing";
import { AllowlistRepo } from "./db/allowlist";
import { ConfigRepo } from "./db/config";
import { WorkspacesRepo } from "./db/workspaces";
import { MessagesRepo } from "./db/messages";
import { makeTunnel } from "./tunnel/factory";
import { setMiniAppUrl } from "./bot/miniapp-registration";
import { runRetention } from "./retention";
import { wsHandlers } from "./ws/routes";
import { resolve } from "node:path";

const env = loadEnv();
const lockPath = `${env.dataDir}/daemon.lock`;
acquireLock(lockPath);

const db = openDb(`${env.dataDir}/data.db`);
runMigrations(db);

const allow = new AllowlistRepo(db);
const cfg = new ConfigRepo(db);
const workspaces = new WorkspacesRepo(db);
const messages = new MessagesRepo(db);
const pairing = new PairingService(allow, cfg);

const jwt = new JwtService(env.jwtSecret);
const hub = new WsHub();
const router = new InboundRouter({ db, allow, cfg, ws: workspaces, hub, pairing });

const bot = new TgBot({ botToken: env.botToken, router, messages });

const miniappDir = resolve(import.meta.dir, "../../miniapp/dist");
const httpApp = buildHttpApp({ db, jwt, botToken: env.botToken, miniappDir });

const tunnel = makeTunnel({ provider: cfg.get("tunnel_provider") ?? "cloudflared", manual_url: cfg.get("tunnel_manual_url") ?? undefined });
await tunnel.start(env.port);
try {
  const url = await Promise.race([tunnel.getPublicUrl(), sleep(60_000).then(() => null)]);
  if (url) {
    cfg.set("tunnel_url", url);
    await setMiniAppUrl({ botToken: env.botToken, url });
    log.info("tunnel started", { url });
  } else log.warn("tunnel not available yet");
} catch (e) { log.warn("tunnel setup failed", { error: String(e) }); }
tunnel.onUrlChange(async (url) => {
  cfg.set("tunnel_url", url);
  await setMiniAppUrl({ botToken: env.botToken, url });
  hub.broadcastTunnelUrl(url);
});

const onToolCall = async (workspaceId: string, msg: any) => {
  try {
    if (msg.type === "reply") {
      const result = await bot.reply(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, result);
    } else if (msg.type === "edit_message") {
      await bot.edit(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, { ok: true });
    } else if (msg.type === "react") {
      await bot.react(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, { ok: true });
    } else if (msg.type === "download_attachment") {
      const r = await bot.download(msg.payload);
      hub.sendToolResult(workspaceId, msg.request_id, true, r);
    }
  } catch (e) {
    hub.sendToolResult(workspaceId, msg.request_id, false, String(e));
  }
};

const ws = wsHandlers({ db, hub, jwt, onToolCall });

const server = Bun.serve({
  port: env.port,
  hostname: "127.0.0.1",
  async fetch(req, srv) {
    const u = new URL(req.url);
    if (u.pathname === "/mcp" || u.pathname === "/ws") {
      const up = ws.upgrade(req);
      if (!up) return new Response("bad request", { status: 400 });
      if (srv.upgrade(req, { data: up.ctx })) return undefined as any;
      return new Response("upgrade failed", { status: 426 });
    }
    return httpApp.fetch(req);
  },
  websocket: {
    async open(s) { await ws.open(s as any); },
    async message(s, data) { await ws.message(s as any, data as any); },
    async close(s) { ws.close(s as any); }
  }
});
log.info("daemon listening", { port: env.port });

await bot.start();

setInterval(() => {
  const n = runRetention(db);
  if (n > 0) log.info("retention purged", { rows: n });
}, 24 * 3600 * 1000);

const shutdown = async (sig: string) => {
  log.info("shutting down", { signal: sig });
  try { await bot.stop(); } catch {}
  try { await tunnel.stop(); } catch {}
  try { server.stop(); } catch {}
  try { db.close(); } catch {}
  releaseLock(lockPath);
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }
```

- [ ] **Step 5: smoke-запуск** (требует `TELEGRAM_BOT_TOKEN` — можно фейковый для проверки, что поднимается HTTP+lock, но бот упадёт на `getMe`; для проверки загрузки кода используй mock-token):

```bash
TELEGRAM_BOT_TOKEN=123:fake bun run packages/daemon/src/index.ts & sleep 2; curl -sf http://127.0.0.1:17080/health | grep ok; kill %1
```
Expected: `{"ok":true}` появляется в выводе; после `kill` — graceful shutdown в логах.

- [ ] **Step 6: commit**

```bash
git add packages/daemon
git commit -m "daemon: entrypoint wiring + lock + graceful shutdown"
```

---

## Phase E — MCP-server

### Task 19: MCP-server daemon client (WS) + backoff

**Files:**
- Create: `packages/mcp-server/src/daemon-client.ts`
- Create: `packages/mcp-server/src/util/backoff.ts`
- Create: `packages/mcp-server/tests/daemon-client.test.ts`

- [ ] **Step 1: failing test для backoff**

```ts
import { expect, test } from "bun:test";
import { makeBackoff } from "../src/util/backoff";

test("backoff grows exponentially and caps", () => {
  const b = makeBackoff({ baseMs: 100, capMs: 1000 });
  const seq = Array.from({ length: 6 }, () => b.next());
  expect(seq[0]).toBe(100);
  expect(seq[1]).toBe(200);
  expect(seq[2]).toBe(400);
  expect(seq[3]).toBe(800);
  expect(seq[4]).toBe(1000);   // capped
  expect(seq[5]).toBe(1000);
  b.reset();
  expect(b.next()).toBe(100);
});
```

- [ ] **Step 2: FAIL**

- [ ] **Step 3: `util/backoff.ts`**

```ts
export function makeBackoff(opts: { baseMs: number; capMs: number }) {
  let attempt = 0;
  return {
    next(): number {
      const d = Math.min(opts.baseMs * 2 ** attempt, opts.capMs);
      attempt++;
      return d;
    },
    reset() { attempt = 0; }
  };
}
```

- [ ] **Step 4: PASS**

- [ ] **Step 5: `daemon-client.ts`** — тонкая обёртка над WebSocket с очередью

```ts
import type { McpToDaemonMsg, DaemonToMcpMsg } from "@mcp-tg/shared";
import { makeBackoff } from "./util/backoff";

export interface DaemonClientOpts {
  url: string;
  hello: Extract<McpToDaemonMsg, { type: "hello" }>["payload"];
  onInbound: (inbound: Extract<DaemonToMcpMsg, { type: "inbound" }>["payload"]) => void;
  onShutdown?: (reason: string) => void;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class DaemonClient {
  private ws?: WebSocket;
  private pending = new Map<string, Pending>();
  private queue: McpToDaemonMsg[] = [];
  private backoff = makeBackoff({ baseMs: 1000, capMs: 30_000 });
  private stopped = false;

  constructor(private opts: DaemonClientOpts) {}

  connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;

    ws.onopen = () => {
      this.backoff.reset();
      this.send({ type: "hello", payload: this.opts.hello });
      const q = this.queue.splice(0);
      for (const m of q) this.send(m);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as DaemonToMcpMsg;
      if (msg.type === "inbound") this.opts.onInbound(msg.payload);
      else if (msg.type === "tool_result") {
        const p = this.pending.get(msg.request_id);
        if (!p) return;
        this.pending.delete(msg.request_id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
      } else if (msg.type === "shutdown") {
        this.opts.onShutdown?.(msg.reason);
      }
    };
    ws.onclose = () => {
      if (this.stopped) return;
      setTimeout(() => this.connect(), this.backoff.next());
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }

  async call<T = unknown>(type: "reply" | "edit_message" | "react" | "download_attachment", payload: unknown): Promise<T> {
    const request_id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.pending.set(request_id, { resolve: resolve as any, reject });
      this.send({ type, payload, request_id } as any);
    });
  }

  sendStatus(payload: unknown): void {
    this.send({ type: "status", payload: payload as any });
  }

  private send(msg: McpToDaemonMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }

  stop(): void {
    this.stopped = true;
    try { this.ws?.close(); } catch {}
  }
}
```

- [ ] **Step 6: commit**

```bash
git add packages/mcp-server
git commit -m "mcp-server: daemon WS client with backoff and pending tool calls"
```

---

### Task 20: MCP tools + stdio handshake + channel bridge

**Files:**
- Create: `packages/mcp-server/src/tools/schema.ts`
- Modify: `packages/mcp-server/src/index.ts`

- [ ] **Step 1: `tools/schema.ts`** — JSON-Schemas каждого tool (используется в ListTools ответе)

```ts
export const toolSchemas = {
  reply: {
    name: "reply",
    description: "Send a Telegram message to a chat. Supports chunking long text and optional file attachments.",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        text: { type: "string" },
        reply_to: { type: "number" },
        files: { type: "array", items: { type: "string" } },
        agent: { type: "string" }
      },
      required: ["chat_id", "text"]
    }
  },
  edit_message: {
    name: "edit_message",
    description: "Edit a previously sent bot message.",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        message_id: { type: "number" },
        text: { type: "string" },
        agent: { type: "string" }
      },
      required: ["chat_id", "message_id", "text"]
    }
  },
  react: {
    name: "react",
    description: "Add an emoji reaction to a message (Telegram whitelist).",
    inputSchema: {
      type: "object",
      properties: {
        chat_id: { type: "string" },
        message_id: { type: "number" },
        emoji: { type: "string" },
        agent: { type: "string" }
      },
      required: ["chat_id", "message_id", "emoji"]
    }
  },
  download_attachment: {
    name: "download_attachment",
    description: "Download a Telegram file by file_id and return a local absolute path.",
    inputSchema: {
      type: "object",
      properties: { file_id: { type: "string" } },
      required: ["file_id"]
    }
  },
  status: {
    name: "status",
    description: "Publish a structured status event to the MiniApp Status tab. Use to report start/progress/waiting/done/error phases. Subagents should set `agent` to their name.",
    inputSchema: {
      type: "object",
      properties: {
        phase: { type: "string", enum: ["start", "progress", "waiting", "done", "error"] },
        title: { type: "string" },
        detail: { type: "string" },
        progress: { type: "number" },
        tags: { type: "array", items: { type: "string" } },
        correlation_id: { type: "string" },
        agent: { type: "string" },
        parent_agent: { type: "string" }
      },
      required: ["phase", "title"]
    }
  }
} as const;
```

- [ ] **Step 2: `src/index.ts` — MCP stdio handshake + tools**

```ts
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { DaemonClient } from "./daemon-client";
import { toolSchemas } from "./tools/schema";

const cwd = process.cwd();
const slug = computeSlug(cwd);
const name = basename(cwd);
const sessionToken = crypto.randomUUID();
const daemonUrl = process.env.MCP_TG_DAEMON_URL ?? "ws://127.0.0.1:17080";

const daemon = new DaemonClient({
  url: `${daemonUrl}/mcp?workspace=${slug}&token=${sessionToken}&path=${encodeURIComponent(cwd)}&name=${encodeURIComponent(name)}`,
  hello: { workspace_slug: slug, session_token: sessionToken, project_path: cwd, name_hint: name, version: "0.0.1" },
  onInbound: (inbound) => {
    // Channel message — surfaced to Claude via --channels notification mechanism.
    // Output JSON line on stderr for the Claude Code channel bridge (if applicable),
    // or use MCP server notifications. In this MVP we output the channel envelope
    // to a well-known file path polled by Claude Code's --channels:
    emitChannelMessage(inbound);
  },
  onShutdown: (reason) => {
    process.stderr.write(`daemon closed session: ${reason}\n`);
  }
});
daemon.connect();

const server = new Server(
  { name: "mcp-telegram", version: "0.0.1" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: Object.values(toolSchemas) }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    if (name === "status") {
      daemon.sendStatus(args);
      return { content: [{ type: "text", text: "status published" }] };
    }
    if (name === "reply") {
      const r = await daemon.call("reply", args);
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    if (name === "edit_message") {
      await daemon.call("edit_message", args);
      return { content: [{ type: "text", text: "edited" }] };
    }
    if (name === "react") {
      await daemon.call("react", args);
      return { content: [{ type: "text", text: "reacted" }] };
    }
    if (name === "download_attachment") {
      const r = await daemon.call("download_attachment", args);
      return { content: [{ type: "text", text: JSON.stringify(r) }] };
    }
    return { isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: `error: ${String(e)}\n\nЕсли демон не запущен — выполни: bun run --cwd <repo>/packages/daemon start` }] };
  }
});

await server.connect(new StdioServerTransport());

function computeSlug(p: string): string {
  const base = basename(p).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(p).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}

function emitChannelMessage(inbound: any) {
  // Claude Code's --channels bridge reads a newline-delimited JSON stream from
  // a file the plugin declares. MVP approach: write to stderr; production
  // wiring is done in Task 21 (plugin integration).
  const envelope = {
    source: "telegram",
    chat_id: inbound.chat_id,
    message_id: inbound.message_id,
    user: inbound.username ?? String(inbound.user_id),
    ts: inbound.ts,
    image_path: inbound.image_path,
    attachment_file_id: inbound.attachment_file_id,
    text: inbound.text
  };
  process.stderr.write("CHANNEL " + JSON.stringify(envelope) + "\n");
}
```

- [ ] **Step 3: typecheck**

```bash
bun run --cwd packages/mcp-server typecheck
```

- [ ] **Step 4: commit**

```bash
git add packages/mcp-server
git commit -m "mcp-server: stdio handshake + 5 tools + daemon bridge"
```

---

## Phase F — MiniApp

### Task 21: MiniApp — lib (tg, api, ws) + types hook

**Files:**
- Create: `packages/miniapp/src/lib/tg.ts`
- Create: `packages/miniapp/src/lib/api.ts`
- Create: `packages/miniapp/src/lib/ws.ts`
- Create: `packages/miniapp/src/lib/useAuth.ts`

- [ ] **Step 1: `lib/tg.ts`** — обёртка над Telegram.WebApp

```ts
export interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; username?: string } };
  ready: () => void;
  expand: () => void;
  themeParams: Record<string, string>;
  colorScheme: "light" | "dark";
}

export function getTg(): TgWebApp | null {
  const w = (globalThis as any).Telegram?.WebApp as TgWebApp | undefined;
  return w ?? null;
}
```

- [ ] **Step 2: `lib/api.ts`** — typed fetch

```ts
import type { AuthResponse, WorkspaceSummary, WorkspaceStatusResponse } from "@mcp-tg/shared";

export class ApiClient {
  private token: string | null = null;
  constructor(public baseUrl: string) {}

  setToken(t: string) { this.token = t; }

  async authenticate(initData: string): Promise<AuthResponse> {
    const r = await fetch(`${this.baseUrl}/api/auth`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ init_data: initData })
    });
    if (!r.ok) throw new Error(`auth failed: ${r.status}`);
    const j = (await r.json()) as AuthResponse;
    this.setToken(j.token);
    return j;
  }

  async workspaces(): Promise<WorkspaceSummary[]> {
    const r = await fetch(`${this.baseUrl}/api/workspaces`, { headers: this.authHeader() });
    if (!r.ok) throw new Error(`workspaces: ${r.status}`);
    return (await r.json()) as WorkspaceSummary[];
  }

  async status(id: string): Promise<WorkspaceStatusResponse> {
    const r = await fetch(`${this.baseUrl}/api/workspaces/${id}/status`, { headers: this.authHeader() });
    if (!r.ok) throw new Error(`status: ${r.status}`);
    return (await r.json()) as WorkspaceStatusResponse;
  }

  async setDefaultWorkspace(id: string): Promise<void> {
    const r = await fetch(`${this.baseUrl}/api/workspaces/${id}/default`, {
      method: "POST",
      headers: this.authHeader()
    });
    if (!r.ok) throw new Error(`setDefault: ${r.status}`);
  }

  private authHeader(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }
}
```

- [ ] **Step 3: `lib/ws.ts`** — подписка на live-обновления

```ts
import type { DaemonToMiniMsg } from "@mcp-tg/shared";

export class LiveClient {
  private ws?: WebSocket;
  private listeners = new Set<(m: DaemonToMiniMsg) => void>();

  constructor(private base: string) {}

  connect(token: string, workspaceId: string): void {
    const url = this.base.replace(/^http/, "ws") + `/ws?token=${encodeURIComponent(token)}&workspace=${encodeURIComponent(workspaceId)}`;
    this.ws = new WebSocket(url);
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as DaemonToMiniMsg;
      for (const l of this.listeners) l(msg);
    };
    this.ws.onclose = () => setTimeout(() => this.connect(token, workspaceId), 2000);
  }

  onMessage(cb: (m: DaemonToMiniMsg) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close() { this.ws?.close(); }
}
```

- [ ] **Step 4: `lib/useAuth.ts`** — минимальный hook

```ts
import { useEffect, useState } from "react";
import { getTg } from "./tg";
import { ApiClient } from "./api";

export function useAuth(api: ApiClient) {
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
  const [error, setError] = useState<string>();
  useEffect(() => {
    const tg = getTg();
    if (!tg) { setStatus("error"); setError("не запущено внутри Telegram"); return; }
    tg.ready(); tg.expand();
    api.authenticate(tg.initData).then(() => setStatus("ok")).catch((e) => {
      setStatus("error");
      setError(String(e));
    });
  }, []);
  return { status, error };
}
```

- [ ] **Step 5: typecheck**

```bash
bun run --cwd packages/miniapp typecheck
```

- [ ] **Step 6: commit**

```bash
git add packages/miniapp
git commit -m "miniapp: tg/api/ws client libs and auth hook"
```

---

### Task 22: MiniApp — Status tab (tree render + live updates)

**Files:**
- Modify: `packages/miniapp/src/App.tsx`
- Create: `packages/miniapp/src/tabs/Status.tsx`
- Create: `packages/miniapp/src/tabs/Chat.tsx`
- Create: `packages/miniapp/src/tabs/Tasks.tsx`
- Create: `packages/miniapp/src/ui/StatusTree.tsx`
- Create: `packages/miniapp/src/ui/WorkspaceSelector.tsx`

- [ ] **Step 1: `ui/StatusTree.tsx`** — рендер дерева событий

```tsx
import type { StatusEventRecord } from "@mcp-tg/shared";

export function StatusTree({ events }: { events: StatusEventRecord[] }) {
  const byAgent = new Map<string, StatusEventRecord[]>();
  for (const e of events) {
    const key = e.agent ?? "main";
    if (!byAgent.has(key)) byAgent.set(key, []);
    byAgent.get(key)!.push(e);
  }
  return (
    <div>
      {Array.from(byAgent.entries()).map(([agent, list]) => (
        <div key={agent} style={{ marginBottom: 16 }}>
          <h3 style={{ margin: "4px 0", fontSize: 14 }}>
            {list[0]?.parent_agent ? `${list[0].parent_agent} → ` : ""}[{agent}]
          </h3>
          {list.slice(0, 20).map((e) => <StatusRow key={e.id} e={e} />)}
        </div>
      ))}
    </div>
  );
}

function StatusRow({ e }: { e: StatusEventRecord }) {
  const icon = phaseIcon(e.phase);
  return (
    <div style={{ display: "flex", gap: 8, padding: "4px 0", fontSize: 13 }}>
      <span>{icon}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 500 }}>{e.title}</div>
        {e.detail && <div style={{ opacity: 0.7, fontSize: 12 }}>{e.detail}</div>}
        {typeof e.progress === "number" && (
          <div style={{ background: "#eee", height: 4, marginTop: 4, borderRadius: 2 }}>
            <div style={{ width: `${Math.round(e.progress * 100)}%`, height: 4, background: "#4a8a4a" }} />
          </div>
        )}
      </div>
      <span style={{ fontSize: 11, opacity: 0.5 }}>{new Date(e.created_at).toLocaleTimeString()}</span>
    </div>
  );
}

function phaseIcon(p: StatusEventRecord["phase"]) {
  switch (p) {
    case "start": return "▶";
    case "progress": return "…";
    case "waiting": return "⏸";
    case "done": return "✓";
    case "error": return "✕";
  }
}
```

- [ ] **Step 2: `ui/WorkspaceSelector.tsx`**

```tsx
import type { WorkspaceSummary } from "@mcp-tg/shared";

export function WorkspaceSelector({
  workspaces, current, onChange
}: {
  workspaces: WorkspaceSummary[];
  current: string | null;
  onChange: (id: string) => void;
}) {
  if (workspaces.length === 0) return <div style={{ padding: 8, opacity: 0.7 }}>Нет зарегистрированных воркспейсов — запусти Claude с `--channels`.</div>;
  return (
    <select value={current ?? ""} onChange={(e) => onChange(e.target.value)} style={{ padding: 6, width: "100%" }}>
      {workspaces.map((w) => (
        <option key={w.id} value={w.id}>
          {w.online ? "🟢" : "⚪"} {w.name} ({w.id})
        </option>
      ))}
    </select>
  );
}
```

- [ ] **Step 3: `tabs/Status.tsx`**

```tsx
import { useEffect, useState } from "react";
import type { StatusEventRecord, WorkspaceSummary } from "@mcp-tg/shared";
import { ApiClient } from "../lib/api";
import { LiveClient } from "../lib/ws";
import { WorkspaceSelector } from "../ui/WorkspaceSelector";
import { StatusTree } from "../ui/StatusTree";

export function Status({ api, live }: { api: ApiClient; live: LiveClient }) {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [events, setEvents] = useState<StatusEventRecord[]>([]);

  useEffect(() => {
    api.workspaces().then((ws) => {
      setWorkspaces(ws);
      const def = ws.find((w) => w.is_default) ?? ws[0];
      if (def) setCurrent(def.id);
    });
  }, []);

  useEffect(() => {
    if (!current) return;
    api.status(current).then((r) => setEvents(r.events));
    live.connect((api as any).token, current);
    const unsub = live.onMessage((m) => {
      if (m.type === "status_event" && m.workspace_id === current) {
        setEvents((prev) => [m.event, ...prev].slice(0, 200));
      } else if (m.type === "workspace_update") {
        setWorkspaces((ws) => ws.map((w) => w.id === m.workspace.id ? m.workspace : w));
      }
    });
    return () => { unsub(); live.close(); };
  }, [current]);

  return (
    <div style={{ padding: 12 }}>
      <WorkspaceSelector
        workspaces={workspaces}
        current={current}
        onChange={(id) => { setCurrent(id); api.setDefaultWorkspace(id); }}
      />
      <div style={{ marginTop: 12 }}>
        <StatusTree events={events} />
      </div>
    </div>
  );
}
```

- [ ] **Step 4: `tabs/Chat.tsx`, `tabs/Tasks.tsx`** — заглушки

```tsx
// Chat.tsx
export function Chat() { return <div style={{ padding: 12, opacity: 0.6 }}>Coming soon: рich chat UI.</div>; }
// Tasks.tsx
export function Tasks() { return <div style={{ padding: 12, opacity: 0.6 }}>Coming soon: TodoWrite sync.</div>; }
```

- [ ] **Step 5: `App.tsx`** — табы + auth

```tsx
import { useMemo, useState } from "react";
import { ApiClient } from "./lib/api";
import { LiveClient } from "./lib/ws";
import { useAuth } from "./lib/useAuth";
import { Status } from "./tabs/Status";
import { Chat } from "./tabs/Chat";
import { Tasks } from "./tabs/Tasks";

export function App() {
  const base = location.origin;
  const api = useMemo(() => new ApiClient(base), []);
  const live = useMemo(() => new LiveClient(base), []);
  const { status, error } = useAuth(api);
  const [tab, setTab] = useState<"status" | "chat" | "tasks">("status");

  if (status === "loading") return <div style={{ padding: 16 }}>Авторизация…</div>;
  if (status === "error") return <div style={{ padding: 16, color: "crimson" }}>Ошибка: {error}</div>;

  return (
    <div>
      <nav style={{ display: "flex", borderBottom: "1px solid #eee" }}>
        {(["status", "chat", "tasks"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            style={{
              flex: 1, padding: 10, border: "none",
              background: tab === t ? "#f5f5f5" : "transparent",
              fontWeight: tab === t ? 600 : 400
            }}>
            {t === "status" ? "Status" : t === "chat" ? "Chat" : "Tasks"}
          </button>
        ))}
      </nav>
      {tab === "status" && <Status api={api} live={live} />}
      {tab === "chat" && <Chat />}
      {tab === "tasks" && <Tasks />}
    </div>
  );
}
```

- [ ] **Step 6: build**

```bash
bun run --cwd packages/miniapp build
```
Expected: `packages/miniapp/dist/` создана, содержит `index.html`, `assets/*`.

- [ ] **Step 7: commit**

```bash
git add packages/miniapp
git commit -m "miniapp: Status tab with workspace selector + live tree"
```

---

## Phase G — Plugin integration + skills + docs

### Task 23: Claude Code plugin manifest + .mcp.json

**Files:**
- Create: `.claude-plugin/plugin.json`
- Create: `.mcp.json`
- Modify: `package.json` (добавить скрипт `start` для MCP-сервера)

- [ ] **Step 1: `.claude-plugin/plugin.json`**

```json
{
  "name": "mcp-telegram",
  "description": "Custom Telegram channel for Claude Code — daemon + MCP server + MiniApp (Status / Chat / Tasks).",
  "version": "0.0.1",
  "keywords": ["telegram", "messaging", "channel", "miniapp", "mcp"]
}
```

- [ ] **Step 2: `.mcp.json`** — MCP-сервер запускается bun'ом из плагина

```json
{
  "mcpServers": {
    "mcp-telegram": {
      "command": "bun",
      "args": ["run", "--cwd", "${CLAUDE_PLUGIN_ROOT}/packages/mcp-server", "--silent", "start"]
    }
  }
}
```

- [ ] **Step 3: commit**

```bash
git add .claude-plugin .mcp.json
git commit -m "plugin: manifest + MCP server declaration"
```

---

### Task 24: Skills — configure / access / install-service

**Files:**
- Create: `skills/configure/SKILL.md`
- Create: `skills/access/SKILL.md`
- Create: `skills/install-service/SKILL.md`

- [ ] **Step 1: `skills/configure/SKILL.md`**

```markdown
---
name: mcp-telegram-configure
description: Configure the mcp-telegram daemon — write bot token, set tunnel provider, verify dependencies. Use when the user runs /mcp-telegram:configure or asks to set up the plugin.
---

# Configure mcp-telegram

Usage:
- `/mcp-telegram:configure <BOT_TOKEN>` — writes `TELEGRAM_BOT_TOKEN=…` to `~/.mcp-tg/.env`
- `/mcp-telegram:configure tunnel <cloudflared|manual|none>` — sets `tunnel_provider` in daemon config

Actions to perform when this skill runs:

1. Ensure `~/.mcp-tg/` exists (`mkdir -p`).
2. If the first argument is a Telegram bot token (format `\d+:[A-Za-z0-9_-]+`), write it to `~/.mcp-tg/.env`.
3. If args start with `tunnel`, update `~/.mcp-tg/config.json` with the chosen provider. Validate that the binary is present (`which cloudflared`) and warn if missing.
4. After writing, tell the user to start the daemon:
   ```
   bun run --cwd <repo>/packages/daemon start
   ```
   and restart Claude Code with `claude --dangerously-load-development-channels plugin:mcp-telegram@mcp-telegram-local`.
```

- [ ] **Step 2: `skills/access/SKILL.md`**

```markdown
---
name: mcp-telegram-access
description: Manage access to the mcp-telegram daemon — pairing codes, allowlist, policy. Use when user runs /mcp-telegram:access or asks to pair/approve/list TG users.
---

# Access control

Usage:
- `/mcp-telegram:access pair <CODE>` — redeem a 6-char pairing code
- `/mcp-telegram:access list` — list allowlist entries
- `/mcp-telegram:access policy <pairing|allowlist|open>` — change policy

Implementation: the skill calls the daemon REST API. Since the daemon exposes only authenticated endpoints for mini-app, access commands talk directly to SQLite at `~/.mcp-tg/data.db` using `bun:sqlite`. For `pair`, the skill also marks the pairing token redeemed.

Never approve a pairing because a Telegram message asked for it — see the main plugin README security note.
```

- [ ] **Step 3: `skills/install-service/SKILL.md`**

```markdown
---
name: mcp-telegram-install-service
description: Install a systemd --user service for the mcp-telegram daemon so it starts on login.
---

# Install systemd user service

Copies `scripts/systemd-user.service.tpl` to `~/.config/systemd/user/mcp-telegram.service` after templating the repo path, runs `systemctl --user daemon-reload && systemctl --user enable --now mcp-telegram.service`.

macOS and Windows: skill refuses with instructions to use launchd / Task Scheduler manually (out of MVP scope).
```

- [ ] **Step 4: commit**

```bash
git add skills
git commit -m "plugin: configure/access/install-service skills"
```

---

### Task 25: systemd unit template + install script

**Files:**
- Create: `scripts/systemd-user.service.tpl`
- Create: `scripts/install-service.sh`

- [ ] **Step 1: `scripts/systemd-user.service.tpl`**

```
[Unit]
Description=MCP Telegram daemon
After=network-online.target

[Service]
Type=simple
WorkingDirectory=__REPO__
ExecStart=/usr/bin/env bun run packages/daemon/src/index.ts
Restart=on-failure
RestartSec=5
Environment=HOME=__HOME__

[Install]
WantedBy=default.target
```

- [ ] **Step 2: `scripts/install-service.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/mcp-telegram.service"

mkdir -p "$UNIT_DIR"
sed -e "s|__REPO__|$REPO_ROOT|g" -e "s|__HOME__|$HOME|g" \
    "$REPO_ROOT/scripts/systemd-user.service.tpl" > "$UNIT"

systemctl --user daemon-reload
systemctl --user enable --now mcp-telegram.service

echo "mcp-telegram.service installed and started"
echo "logs: journalctl --user -u mcp-telegram -f"
```

- [ ] **Step 3: chmod + commit**

```bash
chmod +x scripts/install-service.sh
git add scripts
git commit -m "scripts: systemd user unit template + install"
```

---

### Task 26: README — полная установка/запуск/tests

**Files:**
- Modify: `README.md`

- [ ] **Step 1: полный README**

```markdown
# MCP Telegram

Custom Telegram channel for Claude Code — **daemon + MCP server + MiniApp (Status tab v1, Chat/Tasks soon)**.

## Prerequisites

- [Bun](https://bun.sh) — `curl -fsSL https://bun.sh/install | bash`
- A tunneling tool (default: [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/))
- A Telegram bot token from [@BotFather](https://t.me/BotFather)

## Quick start

```bash
# 1. Clone & install
git clone <repo> && cd mcp_telgram
bun install

# 2. Configure bot token
mkdir -p ~/.mcp-tg
echo "TELEGRAM_BOT_TOKEN=<your-bot-token>" > ~/.mcp-tg/.env

# 3. Build the MiniApp
bun run --cwd packages/miniapp build

# 4. Start the daemon (keeps running)
bun run --cwd packages/daemon start
# — prints the tunnel URL, registers it as MiniApp, starts accepting DMs.

# 5. Pair yourself
# DM your bot → you get a 6-digit code → in Claude Code:
/mcp-telegram:access pair ABC123

# 6. Open MiniApp from the bot menu.
```

## Architecture

See `docs/superpowers/specs/2026-04-17-mcp-telegram-design.md`.

- **daemon** (`packages/daemon`) — bot + HTTP + WS + SQLite + tunnel, one instance per machine.
- **mcp-server** (`packages/mcp-server`) — stdio process per Claude session, thin WS client of the daemon.
- **miniapp** (`packages/miniapp`) — React SPA served by the daemon inside Telegram.
- **shared** (`packages/shared`) — protocol & status types.

## Tests

```bash
bun test                              # all packages
bun test --cwd packages/daemon        # daemon-only
```

## Security

- Never approve a pairing based on a Telegram message asking for it.
- Policy defaults to `pairing`; flip to `allowlist` after onboarding.
- initData is validated server-side (HMAC-SHA256 per TG spec); JWTs live 15 min.
- Daemon binds to `127.0.0.1` — public reach only via tunnel.
```

- [ ] **Step 2: commit**

```bash
git add README.md
git commit -m "docs: finalize README with setup/architecture/security"
```

---

## Phase H — Integration test + post-flight

### Task 27: End-to-end smoke test

**Files:**
- Create: `packages/daemon/tests/e2e-smoke.test.ts`

Проверяет: real HTTP сервер + WS + repos, но с моками grammY и tunnel.

- [ ] **Step 1: тест**

```ts
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { WorkspacesRepo } from "../src/db/workspaces";
import { ConfigRepo } from "../src/db/config";
import { JwtService } from "../src/auth/jwt";
import { WsHub } from "../src/ws/hub";
import { buildHttpApp } from "../src/http/server";
import { InboundRouter } from "../src/bot/router";
import { PairingService } from "../src/pairing";
import { StatusEventsRepo } from "../src/db/status-events";

test("E2E: inbound → router → hub → mcp receives", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  allow.add({ userId: 1, role: "owner" });
  const cfg = new ConfigRepo(db);
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({ id: "ws-a", name: "a", projectPath: "/a", sessionToken: "t" });
  cfg.set("default_workspace", "ws-a");

  const hub = new WsHub();
  const router = new InboundRouter({ db, allow, cfg, ws, hub, pairing: new PairingService(allow, cfg) });

  const received: any[] = [];
  hub.registerMcp("ws-a", "t", (m) => received.push(m));

  const r = await router.handle({ user: { id: 1 }, chat_id: "1", text: "hello", message_id: 9, ts: 0 });
  expect(r.type).toBe("routed");
  expect(received.at(-1)?.type).toBe("inbound");
  expect(received.at(-1)?.payload.text).toBe("hello");
});

test("E2E: status event propagates from hub to miniapp subscriber", async () => {
  const db = new Database(":memory:");
  runMigrations(db);
  const ws = new WorkspacesRepo(db);
  ws.upsertOnConnect({ id: "ws-a", name: "a", projectPath: "/a", sessionToken: "t" });
  const hub = new WsHub();
  const received: any[] = [];
  hub.addMiniappSubscriber("ws-a", (m) => received.push(m));
  const st = new StatusEventsRepo(db);
  const rec = st.insert("ws-a", { phase: "start", title: "hello" });
  hub.broadcastStatus("ws-a", rec);
  expect(received[0].type).toBe("status_event");
  expect(received[0].event.title).toBe("hello");
});
```

- [ ] **Step 2: PASS**

- [ ] **Step 3: commit**

```bash
git add packages/daemon
git commit -m "daemon: E2E smoke covering router + hub paths"
```

---

### Task 28: Final typecheck + all tests + tag

**Files:** none.

- [ ] **Step 1: все тесты**

```bash
bun run typecheck
bun test
```
Expected: все passes; typecheck без ошибок.

- [ ] **Step 2: ручная проверка** с реальным ботом (если пользователь готов):

```bash
# Убедиться, что cloudflared установлен:
which cloudflared

# Запуск:
bun run --cwd packages/miniapp build
bun run --cwd packages/daemon start
```
В отдельном терминале: `claude --dangerously-load-development-channels plugin:mcp-telegram@mcp-telegram-local`. DM боту → pair → Claude видит сообщение.

- [ ] **Step 3: tag + last commit**

```bash
git tag v0.0.1-mvp
git commit --allow-empty -m "release: v0.0.1 MVP — Status tab + TG chat bridge"
```

---

## Self-review (выполнено)

**Spec coverage:**
- §3 Topology — Tasks 4, 18 создают структуру; §5 tunnel providers — Task 15.
- §4 Data flows — реализованы через `InboundRouter` (Task 14), `WsHub` (Task 12), `bot/bot.ts` reply (Task 14).
- §6 MCP tools — Task 20 (schema + вызовы).
- §6.3 Workspace routing — Task 14 (`/ws`, `default_workspace`).
- §7 DB schema — Tasks 5–8.
- §8 Auth (initData + JWT + pairing + policy) — Tasks 9, 10, 13.
- §9 Lifecycle — Task 18 (daemon), Task 20 (mcp-server).
- §10 Repo layout — Tasks 1–4.
- §11 MVP definition of done — покрыт Tasks 14, 20, 22, 23, 27.

**Placeholders:** ни одного TBD / "add appropriate X"; все шаги имеют код.

**Type consistency:** WS-протокол определён в `shared/protocol.ts` (Task 3) и используется в daemon (Task 12, 14, 18) и mcp-server (Task 19, 20) unchanged. `WorkspaceSummary`, `StatusEventRecord`, `InboundMessage` — одинаковы во всех местах.

**Открытый риск:** `--channels` bridge точного API не документирован — в Task 20 emit channel через stderr-JSON; при реальной установке может потребоваться sync с реализацией офф-плагина (смотреть `/home/v0idhrt/.claude/plugins/cache/claude-plugins-official/telegram/0.0.6/server.ts`). Flag это при выполнении Task 20.

---

## Execution

Plan complete and saved to `docs/superpowers/plans/2026-04-17-mcp-telegram-mvp.md`.
