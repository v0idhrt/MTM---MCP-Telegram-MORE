# MiniApp Status Page — Design

**Date:** 2026-04-19
**Status:** Draft — awaiting user review
**Scope:** Redesign the Status tab of the Telegram MiniApp into a proper per-workspace status page with a dashboard strip and a live activity feed. Auto-emit `status_events` from the daemon so the page is populated even when Claude does not manually call the `status` MCP tool.

## 1. Problem

The current `tabs/Status.tsx` shows `WorkspaceSelector` + `StatusTree` backed by `status_events`. In practice the table is empty because:
- `status_events` is only written when Claude explicitly calls the MCP `status` tool (optional, rarely used).
- `tool_events` is written only as a side effect of incoming `status` events (`recordStatusAsToolEvent` in `ws/routes.ts`), so it is also empty.

Meanwhile other tables contain real activity (`approvals` = 48 rows at time of writing, `messages`, `workspaces.last_seen_at`). The Status tab is invisible to the user because none of this surfaces.

## 2. Goals

- Make the Status tab non-empty out of the box by auto-emitting events from daemon-internal activity.
- Turn the tab into a page that gives a live at-a-glance view of daemon health and recent work.
- Keep scope small: one spec, one plan, no new dependencies, no new tables.

## 3. Non-goals

- No session/subagent tree visualisation (drop `StatusTree` for v1).
- No filter tabs (All/Tools/Approvals/System).
- No event search, no edit/delete.
- No changes to the `status_events` schema or retention policy (30 days, config-driven).
- No changes to Chat or Tasks tabs.

## 4. User-facing design

### 4.1 Layout (top to bottom)

1. **WorkspaceSelector** — unchanged, sticky top.
2. **Dashboard strip** — horizontally scrollable row of 5 chip-style cards. On wide viewports wraps into a 2×3 grid (one slot empty).
3. **Divider + section label** «Активность».
4. **Feed** — flat chronological list of events, newest first, virtualised/paginated.

Both strip and feed live inside the existing `main` of `App.tsx`; the tab must still fit inside Telegram's `100dvh` with safe-area insets.

### 4.2 Dashboard cards

Each card is ~120px wide, ~72px tall, rounded 14px, matches current theme tokens (`theme.bg`, `theme.border`, `theme.text`, `theme.textMuted`, `theme.accent`, `theme.danger`).

| Card             | Primary value                             | Secondary line                      | State logic                                           |
|------------------|-------------------------------------------|-------------------------------------|-------------------------------------------------------|
| Approvals pending| integer count                             | «ждут решения» / «нет заявок»       | Yellow background + badge when `count > 0`. Click → scrolls feed to first approval event. |
| MCP link         | `online` / `offline`                      | «heartbeat Ns ago» or «—»           | Green dot online, grey dot offline. Source: `workspaces.last_seen_at` (online if ≤ 60s). |
| Tunnel           | provider (`tuna`/`cloudflared`/`none`)    | shortened URL (host only)           | Accent if URL changed within last 5 min; click copies URL. |
| Last activity    | relative time («5m», «just now», «idle») | kind label of last event            | Muted if no events; accent if <1 min ago.            |
| Today tools      | integer count                             | «за 24ч»                            | Neutral.                                              |

Cards render skeleton placeholders until the summary request resolves. A failed summary request shows the cards with «—» values and a small retry link below the strip.

### 4.3 Feed item

One row, fixed height ~56px.

```
[icon]  Title line (truncated, 1 line)            HH:MM
        detail or tags (muted, 1 line)
```

Icon by `kind` from `tags_json`:
- `tool` — wrench glyph, colour by phase (`start`→accent, `done`→text, `error`→danger).
- `approval` — ✓ (approved, accent green), ✗ (denied, danger), ⏳ (created/pending, muted).
- `system` — gear glyph, muted.

Tap expands the row inline: reveals full `detail`, `tags`, `duration_ms`, `correlation_id` (small monospace). Second tap collapses. No modal/bottom-sheet.

### 4.4 Empty state

If `events.length === 0` after load, show centred text «Пока пусто. Активность появится, когда Claude что-то сделает в этом воркспейсе.» plus a small «Обновить» button that re-issues `api.status`.

### 4.5 Live updates

On each incoming WS `status_event` for the current workspace:
- Prepend to feed (cap 200 as today).
- Recompute «Last activity» card from newest event timestamp.
- Increment «Today tools» if `kind === "tool"` and event within last 24h.
- If `kind === "approval"`, refresh summary to get new pending count (cheap single request).

## 5. Backend design

### 5.1 Auto-emission (the main missing piece)

A single helper `emitAutoStatus(db, hub, wsId, input)` writes to `status_events` and broadcasts via `hub.broadcastStatus`. `StatusEventInput.tags_json` gains a well-known key `kind` with values `"tool" | "approval" | "system"`. No schema migration.

Hook points:

1. **`packages/daemon/src/ws/routes.ts`** — inside the MCP message handler, before `deps.onToolCall`:
   - `type: "reply" | "edit_message" | "react" | "download_attachment" | "screenshot" | "list_monitors"` → emit with `kind:"tool"`, `phase:"start"`, `title` = tool name, `detail` = short args summary. After `onToolCall` resolves/rejects, emit a paired `done`/`error` with `duration_ms` and optional result summary. Share a `correlation_id` between the pair.
   - On WS `close` for an `mcp` context → emit `{kind:"system", phase:"done", title:"MCP disconnected"}`. On first register (today `registerMcp`) → `{kind:"system", phase:"start", title:"MCP connected"}`.

2. **`packages/daemon/src/approvals.ts`**:
   - On create → `{kind:"approval", phase:"start", title: <tool requested>, detail: reason}`.
   - On resolve (approved) → `{kind:"approval", phase:"done", title:"approved"}`.
   - On resolve (denied) → `{kind:"approval", phase:"error", title:"denied"}`.
   Correlation by `approval_id` string.

3. **`packages/daemon/src/index.ts`** (tunnel wiring):
   - After `setMiniAppUrl` succeeds → for every known workspace emit `{kind:"system", phase:"done", title:"Tunnel ready", detail: url}`. (Global event, so write once per workspace in `workspaces` table, or pick `default_workspace` only. We choose default only to avoid spam; see §8 decision.)

The existing `recordStatusAsToolEvent` mirror to `tool_events` stays; it still serves the long-term analytics idea and costs nothing.

### 5.2 Summary endpoint

New: `GET /api/workspaces/:id/status/summary`

Response:
```ts
{
  approvals_pending: number,
  mcp_online: boolean,
  mcp_last_seen: number | null,      // epoch ms
  tunnel_provider: string | null,
  tunnel_url: string | null,
  tunnel_started_at: number | null,  // epoch ms, best-effort (cached in-memory at daemon start + tunnel restart)
  last_event_at: number | null,
  tools_24h: number
}
```

Implementation: single SQL query block using existing repos (`ApprovalsRepo`, `WorkspacesRepo`, `StatusEventsRepo`, `ConfigRepo`). Tunnel start time is tracked by a new in-memory field on the daemon context, not persisted.

Routed from `routes-status-summary.ts`; mounted from `http/server.ts` next to existing status route.

### 5.3 WS protocol

No new message types. `status_event` WS messages already carry the full record; frontend uses `event.tags_json.kind` for icons.

## 6. Frontend components

New files under `packages/miniapp/src/ui/`:
- `StatusDashboard.tsx` — renders 5 cards from `StatusSummary`; handles loading/error.
- `StatusCard.tsx` — shared primitive (title, value, secondary, tone, optional onClick).
- `StatusFeed.tsx` — virtualised list (reuse `react-virtuoso` already installed), flat, newest first, tap-to-expand.
- `StatusFeedItem.tsx` — one row, icon + title + time + expanded body.

Modified:
- `packages/miniapp/src/tabs/Status.tsx` — rewritten. Uses `useStatusSummary` hook (polls every 15s + reacts to WS) and `useStatusFeed` hook (initial fetch + WS prepend). Drops direct `StatusTree`.

Removed (or kept unused for now, deleted in cleanup pass):
- `packages/miniapp/src/ui/StatusTree.tsx` references from `Status.tsx`. Leave the file for now — may return later for subagent tree.

New hooks under `packages/miniapp/src/chat/hooks/` (colocated with existing `useApprovals`, `useChatHistory`):
- `useStatusSummary(api, wsId)` — fetch + 15s interval + `ws:workspace_update` refresh.
- `useStatusFeed(api, live, wsId)` — initial load + WS prepend.

New `api.statusSummary(wsId)` in `lib/api.ts`.

New `StatusSummary` type in `packages/shared/src/protocol.ts`.

## 7. Testing strategy

### Daemon
- `packages/daemon/tests/status-auto-emit.test.ts` — new:
  - Incoming MCP `reply` with a stub `onToolCall` → `status_events` gains exactly one `start` and one `done` row with matching `correlation_id`, `kind:"tool"` in tags.
  - Approval create + approve → two rows with matching correlation, `kind:"approval"`, phases `start` then `done`.
  - Tunnel start path → one `system` row per workspace for the default workspace only.
- `packages/daemon/tests/http-status-summary.test.ts` — new:
  - Seed workspaces/approvals/status_events → `GET /api/workspaces/:id/status/summary` returns correct counts, mcp_online flag flips on `last_seen_at` threshold, `tools_24h` excludes events older than 24h.
- Existing tests must stay green (`retention`, `status-events-repo`, `e2e-smoke`, etc.). `e2e-smoke` likely needs a small update because MCP `reply` now additionally emits status events — assert count delta is ≥2 new rows.

### MiniApp
- `packages/miniapp/tests/StatusDashboard.test.tsx` — renders all 5 cards with full summary; shows «—» when summary fields are null; click on Approvals card triggers scroll callback.
- `packages/miniapp/tests/StatusFeed.test.tsx` — renders list with three events (tool/approval/system), correct icons, expands on click.
- `packages/miniapp/tests/useStatusFeed.test.ts` — prepends on WS, caps at 200, ignores events for other workspace.

### Manual
- Open MiniApp in Telegram, verify cards populate within 1s, then send a message via MCP `reply` → observe both `tool:start` and `tool:done` rows appear.
- Approve a pending request in Telegram → observe `approval:done` row.

## 8. Decisions / trade-offs

- **Reuse `status_events`** rather than new table: keeps WS hub, retention, and protocol unchanged. Cost: overloading a table intended for Claude-authored events. Accept the overload and document `kind` in `tags_json`.
- **Tunnel event for default workspace only**: avoids N events per tunnel restart across every workspace. Users mostly look at one workspace. Alternative (emit per workspace) was rejected for noise.
- **In-memory `tunnel_started_at`**: not persisted. After daemon restart we lose «changed Nm ago» freshness indicator until the next tunnel restart. Acceptable; a persisted field is easy to add later.
- **Polling summary every 15s**: simpler than a new WS message type (`status_summary_update`). The WS already broadcasts `status_event` and `workspace_update`, which trigger targeted refreshes; the 15s poll is a belt-and-suspenders baseline.
- **Keep `StatusTree.tsx` on disk but unused**: may come back when subagents actually set `correlation_id`. Costs nothing to keep.

## 9. Affected files (summary)

```
packages/shared/src/protocol.ts              # + StatusSummary, + tags_json.kind convention
packages/daemon/src/ws/routes.ts             # + auto-emit around onToolCall; MCP connect/disconnect
packages/daemon/src/approvals.ts             # + auto-emit on create/resolve
packages/daemon/src/index.ts                 # + tunnel ready event (default workspace)
packages/daemon/src/http/server.ts           # + mount /status/summary
packages/daemon/src/http/routes-status-summary.ts   # NEW
packages/daemon/src/db/status-events.ts      # (optional) helper `insertWithKind`
packages/daemon/tests/status-auto-emit.test.ts      # NEW
packages/daemon/tests/http-status-summary.test.ts   # NEW

packages/miniapp/src/tabs/Status.tsx         # rewrite
packages/miniapp/src/ui/StatusDashboard.tsx  # NEW
packages/miniapp/src/ui/StatusCard.tsx       # NEW
packages/miniapp/src/ui/StatusFeed.tsx       # NEW
packages/miniapp/src/ui/StatusFeedItem.tsx   # NEW
packages/miniapp/src/lib/api.ts              # + statusSummary
packages/miniapp/src/chat/hooks/useStatusSummary.ts   # NEW (or status/hooks/)
packages/miniapp/src/chat/hooks/useStatusFeed.ts      # NEW
packages/miniapp/tests/StatusDashboard.test.tsx       # NEW
packages/miniapp/tests/StatusFeed.test.tsx            # NEW
packages/miniapp/tests/useStatusFeed.test.ts          # NEW
```

## 10. Rollout

Single dev branch commit series; no feature flag. Migration-free (no schema changes). Existing data (empty `status_events`) becomes non-empty after next tool call. No backward-incompat for MCP server (old calls still work, they just now auto-emit).
