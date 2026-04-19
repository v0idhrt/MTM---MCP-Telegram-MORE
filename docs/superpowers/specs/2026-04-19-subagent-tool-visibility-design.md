# Sub-agent & Tool Visibility — Design

**Status:** Draft
**Date:** 2026-04-19
**Scope:** Make Claude Code's live tool activity (including sub-agents) observable in the miniapp.

## Problem

The user cannot tell what Claude Code is doing at any given moment:
- Only tool calls routed through the MCP server (reply/screenshot/react/edit) show up as `status_events`.
- Built-in tools (Read, Edit, Bash, Grep, Task, etc.) never reach the daemon.
- Sub-agents launched via `Agent(subagent_type=...)` are completely invisible — their tool calls happen in a child context the daemon knows nothing about.

The schema for sub-agent hierarchy already exists (`tool_events.agent` / `parent_agent`, plus `ToolChip` with `AgentPill`), but nothing populates it for Claude Code's own activity.

## Goals

1. Show the user what main-agent is doing **right now** (sticky live indicator).
2. Show each sub-agent's activity grouped into a collapsible bubble, so the main chat stays readable.
3. Keep a 7-day audit trail of all tool events (for debugging "what did agent X do earlier").
4. Zero-friction setup: installing hooks happens inside the existing `/mcp-telegram:configure` skill.

## Non-goals

- Mirroring full tool input/output (sizes are unbounded; we keep a short summary + error detail only).
- Cross-workspace aggregation (each workspace's activity is isolated).
- Retroactive event capture (no backfill — events only start being captured once hooks are installed).

## Architecture

```
Claude Code (main agent)
  │ PreToolUse / PostToolUse / SubagentStop hooks
  │      ↓ curl POST (hookToken auth)
  │  ┌───────────────────────────────────┐
  │  │ daemon :PORT/api/hook/tool-events │
  │  └───────────┬───────────────────────┘
  │              │
  │              ↓
  │   ┌─────────────────────────────────────┐
  │   │ tool_events (7d TTL, hourly cleanup)│
  │   │ agent_sessions (never pruned)       │
  │   │ status_events (only "important")    │
  │   └──────────┬──────────────────────────┘
  │              │
  │              ↓
  │   ┌────────────────────────────────────────┐
  │   │ WsHub                                   │
  │   │  ├ broadcastToolEvent  (all, opt-in)    │
  │   │  ├ broadcastAgentState (aggregated)     │
  │   │  └ broadcastStatus    (important only)  │
  │   └──────────┬──────────────────────────────┘
  │              ↓
  │   ┌──────────────────────┐
  │   │ miniapp              │
  │   │  ├ StickyStatusBar   │  live "what's happening"
  │   │  ├ AgentBubble       │  collapsible drill-down
  │   │  └ ToolChip          │  existing, extended w/ agent_label
  │   └──────────────────────┘
  │
  └─ `Agent(subagent_type=debugger)` spawns child process with its own
     $CLAUDE_SESSION_ID; same hooks fire there and POST to the same endpoint.
```

## Design decisions

All choices below came out of the brainstorming round (Q1–Q6):

| # | Decision | Rationale |
|---|----------|-----------|
| Q1 | Store all events; broadcast only "important" to live feed; Read/Grep available via drill-down WS channel when bubble is expanded | Keep feed readable without losing audit data |
| Q2 | `agent = short(session_id)`, `agent_label = "debugger" \| "frontend-engineer" \| ...`, `parent_agent = short(parent_session_id)` or "main" | Parallel sub-agents stay distinguishable; no prompt-parsing hacks |
| Q3 | Collapsible AgentBubble in chat feed (not separate tab, not flat indent) | Main chat density stays low; drill-down is one click |
| Q4 | Sticky header above chat ("main: Edit · file.ts") | Instant answer to "what's it doing right now?" with minimal screen cost |
| Q5 | TTL 7 days + hourly cleanup | ~65 MB/week worst case on sqlite — easy budget, full audit |
| Q6 | Fold hook installation into existing `/mcp-telegram:configure` | One less skill to remember |

## Hook protocol

### Request

`POST /api/hook/tool-events`
**Auth:** `Authorization: Bearer $MCP_TG_HOOK_TOKEN` (existing mechanism, see `middleware.ts::hookTokenAuth`).
**Content-Type:** `application/json`

Payload schema (Claude Code pipes hook-context JSON through stdin to curl; the hook script reshapes it before POST):

```json
{
  "event": "PreToolUse | PostToolUse | SubagentStop",
  "workspace_slug": "myproject",
  "session_id": "sess_a1b2c3d4e5f6",
  "parent_session_id": "sess_root",
  "agent_label": "debugger",
  "tool_name": "Bash",
  "tool_use_id": "toolu_abc123",
  "tool_input": { "command": "pytest ..." },
  "tool_response": { "output": "..." },
  "duration_ms": 2341,
  "timestamp": 1713542400000,
  "stop_reason": "success",
  "total_tool_calls": 12
}
```

### Normalization rules

- `session_id` → `agent` (truncated to 8 chars).
- `parent_session_id` matching workspace's root session → `parent_agent = "main"`.
- If `parent_session_id` is absent, fall back to `parent_agent = "main"` (version skew tolerance).
- `correlation_id = session_id + ":" + tool_use_id` (links PreToolUse to its PostToolUse).
- `args_summary` (≤120 chars) derived per tool-type by `packages/shared/src/tool-summary.ts`:
  - `Bash` → first 120 chars of `tool_input.command`
  - `Edit`/`Write`/`MultiEdit` → `basename(tool_input.file_path)`
  - `Read` → `basename(tool_input.file_path)`
  - `Task` → `subagent_type + ": " + description`
  - `mcp__*` → `tool_name + " " + JSON.stringify(input).slice(0,100)`
  - Default → JSON-stringified input, truncated.
- `tool_response` only captured when phase is `error`; stored in `detail` column (first 200 chars of error message). Successful outputs are discarded — they can be arbitrarily large.
- Phase mapping:
  - `PreToolUse` → `phase = "start"`
  - `PostToolUse` with no error flag → `phase = "done"`
  - `PostToolUse` with `tool_response.error` or non-zero exit indicator → `phase = "error"`
  - `SubagentStop` → not a phase; writes to `agent_sessions` only.
- `is_important = isImportantTool(tool_name)` — see `packages/shared/src/tool-importance.ts`.

### Event handlers

| Event | DB action | Broadcast |
|-------|-----------|-----------|
| `PreToolUse` | INSERT tool_events(phase:start); UPSERT agent_sessions (started_at on first seen) | broadcastToolEvent; broadcastAgentState |
| `PostToolUse` | INSERT tool_events(phase:done\|error, duration_ms); INCREMENT agent_sessions.total_tool_calls; if is_important → emit status_events(kind:tool) | broadcastToolEvent; broadcastStatus (if important); broadcastAgentState |
| `SubagentStop` | UPDATE agent_sessions SET finished_at, stop_reason, total_tool_calls | broadcastAgentState |

Response: `204 No Content` on success; `400` bad payload; `401` missing/invalid hookToken; `404` unknown workspace_slug.

### Hook command (shipped to user's settings.json)

```bash
curl -s -X POST http://localhost:${MCP_TG_DAEMON_PORT}/api/hook/tool-events \
  -H "Authorization: Bearer ${MCP_TG_HOOK_TOKEN}" \
  -H "Content-Type: application/json" \
  -d @-
```

(Claude Code pipes the full hook JSON context to stdin; our hook script wraps it with `workspace_slug` + `event` fields before piping onward.)

## Data model

### Migration `005_tool_events_v2.sql`

```sql
-- Extend tool_events with session-based agent model + importance flag
ALTER TABLE tool_events ADD COLUMN agent_label TEXT;
ALTER TABLE tool_events ADD COLUMN is_important INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tool_events_ws_created
  ON tool_events(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tool_events_ws_agent
  ON tool_events(workspace_id, agent, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tool_events_corr
  ON tool_events(correlation_id);

-- New: agent lifecycle tracking
CREATE TABLE IF NOT EXISTS agent_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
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
```

Schema version bumps from `"4"` → `"5"`.

### Tool importance classifier

`packages/shared/src/tool-importance.ts`:

```ts
const IMPORTANT_TOOLS = new Set([
  "Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Task",
]);

export function isImportantTool(name: string): boolean {
  return IMPORTANT_TOOLS.has(name) || name.startsWith("mcp__");
}
```

Why these: they *change state*. Read/Grep/Glob/LS are observational — fine for drill-down but noise in the main feed.

### Retention

- Env `TOOL_EVENTS_TTL_DAYS` (default `7`).
- Daemon runs a cleanup job hourly: `DELETE FROM tool_events WHERE created_at < ?`.
- `agent_sessions` is never pruned (small table, useful for high-level history).
- `status_events` retention unchanged (existing behavior).

## Daemon endpoints

All new endpoints in `packages/daemon/src/http/routes-tool-events.ts`:

```
POST /api/hook/tool-events                                    [hookTokenAuth]
  Ingests hook payload per § Hook protocol.
  Returns 204.

GET  /api/workspaces/:id/tool-events                          [jwtAuth]
     ?agent=<short>&limit=&cursor=
  Drill-down for a given agent (or all if agent omitted).
  Cursor-paginated via existing cursorPage helper.
  Returns { events: ToolEvent[], next_cursor?: string }.

GET  /api/workspaces/:id/agent-sessions                       [jwtAuth]
     ?active=true
  List sessions. active=true filters finished_at IS NULL.
  Used by StickyStatusBar for initial snapshot + AgentBubble for session metadata.
  Returns { sessions: AgentSession[] }.
```

## WebSocket protocol

### New channels

Added to `WsHub`:

```ts
broadcastToolEvent(workspaceId: string, event: ToolEventPayload): void;
broadcastAgentState(workspaceId: string, snapshot: AgentStateSnapshot): void;
```

`broadcastStatus` already exists and keeps its semantics — "important" tool events are duplicated there so the existing live feed logic picks them up without a new subscription.

### Subscribe/unsubscribe

New messages on the existing miniapp WS connection:

```
Client → Server:
  { "type": "subscribe_tools",   "agent": "a1b2c3d4" }
  { "type": "unsubscribe_tools", "agent": "a1b2c3d4" }

Server → Client:
  { "type": "tool_event",  "event": {...ToolEvent} }
  { "type": "agent_state", "snapshot": {...AgentStateSnapshot} }
```

- `subscribe_tools` verifies the requested `agent` belongs to the authenticated workspace. Foreign agent → permission denied.
- Only subscribed clients receive `tool_event` pushes; unsubscribed clients (bubble collapsed or never opened) don't pay for the stream.
- `agent_state` is pushed unconditionally on every start/done/stop — payload is tiny (active sessions only).

### AgentStateSnapshot shape

```ts
interface AgentStateSnapshot {
  workspace_id: string;
  active_sessions: Array<{
    agent: string;                // short id
    agent_label: string | null;   // "debugger" | null (main)
    parent_agent: string | null;
    started_at: number;
    current_tool: {
      tool_name: string;
      args_summary: string | null;
      started_at: number;
    } | null;                     // null = between tool calls
  }>;
}
```

## Miniapp

### File layout

```
packages/miniapp/src/chat/
  ├─ StickyStatusBar.tsx        NEW
  ├─ AgentBubble.tsx            NEW
  ├─ ToolChip.tsx               EXTEND (add agent_label pill)
  └─ ChatView.tsx               MODIFY (mount StickyStatusBar + thread AgentBubbles into feed)

packages/miniapp/src/state/
  ├─ useAgentState.ts           NEW
  ├─ useToolEvents.ts           NEW
  └─ wsClient.ts                EXTEND (subscribe_tools / unsubscribe_tools)

packages/shared/src/
  ├─ tool-events.ts             NEW (ToolEvent, AgentSession, AgentStateSnapshot types)
  ├─ tool-importance.ts         NEW (isImportantTool)
  └─ tool-summary.ts            NEW (summarizeToolInput per tool-type)
```

### StickyStatusBar

- Source of truth: `useAgentState()` returning the latest `AgentStateSnapshot`.
- Hidden when `active_sessions.length === 0`.
- Single active session: shows `agent_label || "main"` + `current_tool.tool_name · args_summary` + running timer (tick every second).
- Multiple active sessions: shows `"main + N subagents running"` + aggregate timer (max start_time).
- Tap opens a bottom-sheet with the per-session list.
- Pulsing dot CSS animation while any session has `current_tool != null`.

### AgentBubble

Rendered inline in chat feed at the position of its first `tool_event` (ordered by `agent_sessions.started_at`).

Collapsed state (default after `SubagentStop`):
```
▸ debugger#a1b2  ✓  12 tools · 4.3s
```

Expanded state:
- WS `subscribe_tools(agent)` on open, `unsubscribe_tools` on close.
- HTTP `GET /tool-events?agent=<short>` fetches history once; live events append via WS.
- Inner rendering: `ToolChip` for each event, unimportant tools collapsed behind a "show N more" toggle.
- Active bubble (`finished_at == null`) is expanded by default with pulsing dot.

### ToolChip extension

Add `agent_label` badge before `tool_name` (existing `AgentPill` component can be reused with the label). No other visual changes.

### State hooks

- `useAgentState()`:
  - On mount: `GET /agent-sessions?active=true` for initial snapshot.
  - WS `agent_state` messages replace local state.
  - On WS reconnect: re-fetch initial snapshot.
- `useToolEvents(agent)`:
  - On mount: `GET /tool-events?agent=<short>&limit=50`.
  - WS subscribes for `agent`, appends incoming events.
  - On unmount: unsubscribes.

## Configuration flow

`/mcp-telegram:configure` gains a step:

> "Install Claude Code hooks for tool visibility? [Y/n]"

On yes:
1. Reads current `~/.claude/settings.json` (or creates if missing).
2. Merges in hook entries for `PreToolUse`, `PostToolUse`, `SubagentStop` that POST to `http://localhost:${MCP_TG_DAEMON_PORT}/api/hook/tool-events` with `$MCP_TG_HOOK_TOKEN`.
3. Writes workspace_slug into hook env so the script can include it in payload.
4. Reports success; prints a snippet the user can copy if they prefer manual install.

Reconfiguration is idempotent — re-running `/mcp-telegram:configure` with hooks already installed detects and skips.

To remove hooks: `/mcp-telegram:configure --no-hooks` (flag strips the entries).

## Testing

### Daemon (Bun test)

- `tool-events-hook.test.ts`:
  - PreToolUse → inserts phase:start + upserts agent_sessions
  - PostToolUse → inserts phase:done + increments total_tool_calls
  - PostToolUse with error flag → phase:error
  - SubagentStop → sets finished_at + stop_reason
  - Important tool → emits status_events(kind:tool)
  - Unimportant tool → only tool_events, no status_events
  - Summarizer correctness per tool-type
  - hookToken auth (401 without / with bad token)
  - Unknown workspace_slug → 404

- `tool-events-ttl.test.ts`:
  - Cleanup removes tool_events older than TTL
  - agent_sessions survives cleanup

- `agent-sessions-endpoint.test.ts`:
  - `?active=true` filters finished_at IS NULL
  - JWT required

- `ws-tool-events.test.ts`:
  - subscribe_tools delivers only matching-agent events
  - unsubscribe stops delivery
  - Foreign-workspace agent → permission denied
  - agent_state broadcast on each start/done/stop

- `migrations.test.ts` (update):
  - Schema version "4" → "5"
  - agent_sessions table + tool_events columns exist

### Shared

- `tool-importance.test.ts`: positive + negative cases including `mcp__*` prefix.
- `tool-summary.test.ts`: one test per tool-type summarizer; length capping.

### Miniapp (Bun test + @testing-library)

- `StickyStatusBar.test.tsx`: hidden/single/multi/tap-opens-drawer/pulsing.
- `AgentBubble.test.tsx`: collapse/expand/subscribe-on-expand/unsubscribe-on-collapse/unimportant toggle/active auto-expanded.
- `ToolChip.test.tsx` (update): renders agent_label when present.
- `useAgentState.test.ts`: initial fetch; WS replacement; reconnect re-fetch.

### E2E smoke (extension of `e2e-smoke.test.ts`)

- Simulate: Main PreToolUse(Task) → child PreToolUse(Bash) → child PostToolUse(Bash) → SubagentStop.
- Assert: WS messages (agent_state active → empty) + DB state (agent_sessions finished, tool_events count).
- Assert: `GET /tool-events?agent=<short>` returns the child's events.

## Implementation phases (TDD order)

1. Migration `005_tool_events_v2.sql` + schema test.
2. `isImportantTool` + `summarizeToolInput` (shared) + unit tests.
3. `ToolEventsRepo.insert` + TTL cleanup job + tests.
4. `AgentSessionsRepo` (upsert/finish/increment) + tests.
5. HTTP `POST /hook/tool-events` handler + tests.
6. HTTP `GET /tool-events` + `GET /agent-sessions` + tests.
7. `WsHub.broadcastToolEvent` + `broadcastAgentState` + subscribe/unsubscribe + tests.
8. Miniapp state hooks (`useAgentState`, `useToolEvents`) + tests.
9. Miniapp UI components (StickyStatusBar, AgentBubble, ToolChip extension) + tests.
10. Wire into `ChatView` + e2e-smoke.
11. `/mcp-telegram:configure` hook-install step.

Each phase is independently mergeable and green.

## Risks / open questions

- **Hook env variable naming.** Claude Code's hook env schema (`$CLAUDE_SESSION_ID`, `$CLAUDE_TOOL_USE_ID`, `$CLAUDE_PARENT_SESSION_ID`) needs to be verified against the installed version during phase 11. If `$CLAUDE_PARENT_SESSION_ID` is missing, fall back to `parent_agent = "main"` (noted in normalization rules).
- **Hook payload size.** `tool_input` for MultiEdit can be large. The hook script must transform it before POST — we only need `file_path` and edit count. Payload cap 16 KB; truncate with warning if exceeded.
- **Clock skew.** `duration_ms` in PostToolUse is measured by Claude Code; we trust it rather than computing from start/stop timestamps.
- **Hook script language.** Proposal: ship a small `bash` shim in `packages/plugin/hooks/` referenced from `settings.json`. Keeps the inline JSON clean.

## Out of scope (future work)

- Exporting tool-event traces for offline analysis.
- Replay / simulation of past sessions.
- Cross-workspace aggregated dashboard.
- Filtering/search inside AgentBubble.
