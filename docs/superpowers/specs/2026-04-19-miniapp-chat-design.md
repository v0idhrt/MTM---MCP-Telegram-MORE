# MiniApp Chat — Design

Дата: 2026-04-19
Статус: Approved
Связан с: `docs/superpowers/specs/2026-04-17-mcp-telegram-design.md`

## 1. Цель

Полноценная вкладка `Chat` в MiniApp: гибрид мессенджера и IDE-activity-view. Пользователь видит ленту разговора с Claude вперемешку с компактными tool-чипами хроники, отправляет сообщения и файлы прямо из miniapp, решает approval-prompt'ы inline. Status остаётся отдельной вкладкой с детальным structured-tree.

## 2. Решения

| # | Вопрос | Решение |
|---|---|---|
| 1 | Назначение Chat | Hybrid IDE-like: лента сообщений + хроника tool-вызовов |
| 2 | Граница со Status | Status — детальное structured-дерево; Chat — упрощённая лента, тап по chip → переход в Status |
| 3 | Поле ввода | Полноценный input + attach |
| 4 | Источник истории | SQLite, текущий workspace, пагинация, live-обновления через WS |
| 5 | Раскладка | Хроника + sticky live-pill сверху |
| 6 | Subagent identification | Цветной pill-tag перед сообщением/чипом (`backend-engineer`, `code-reviewer`, …) |
| 7 | Markdown | Полный GFM (таблицы, чек-листы, картинки, footnotes) + sanitize + code-highlight |
| 8 | Вложения | Двусторонние, любые типы (картинки inline, файлы — карточка с download) |
| 9 | Approvals | Inline-карточки в ленте + persistent badge на Status-иконке |
| 10 | Тема | `Telegram.WebApp.themeParams` (light/dark автоматом) |

## 3. Архитектура и модули

### 3.1 Frontend (`packages/miniapp`)

```
src/chat/
  Chat.tsx              orchestration: подписки, layout, держит state
  LivePill.tsx          sticky-баннер «что Claude делает сейчас»
  MessageFeed.tsx       виртуализированный список (react-virtuoso)
  MessageBubble.tsx     пузырь user/claude + agent pill + meta + markdown
  ToolChip.tsx          компактный чип tool-вызова
  ApprovalCard.tsx      inline-карточка approval с кнопками
  Composer.tsx          input area: textarea + attach + send
  AttachmentTile.tsx    превью картинки/файла
  MarkdownView.tsx      sanitized GFM (marked + DOMPurify + shiki)
  AgentPill.tsx         цветной pill-tag
  hooks/
    useChatHistory.ts   load page + merge WS events + pagination
    useChatSend.ts      optimistic send + upload progress + retry
    useApprovals.ts     pending list + decide
  lib/
    agentColor.ts       hash(agent_name) → стабильный цвет
    theme.ts            биндинг к Telegram.WebApp.themeParams
```

**Принцип изоляции:** каждый файл — одна задача, понятен без чтения соседей. Source of truth для данных — `useChatHistory`, компоненты-презентеры зависят от него через props.

### 3.2 Backend (`packages/daemon`)

Новые эндпоинты:

| Endpoint | Метод | Назначение |
|---|---|---|
| `/api/workspaces/:id/messages` | `GET ?cursor&limit` | страница истории из SQLite |
| `/api/workspaces/:id/send` | `POST { text, attachments[] }` | inbound от miniapp — то же ядро, что обрабатывает TG-сообщения |
| `/api/uploads` | `POST multipart` | загрузка вложений → `{ file_id, mime, size }` |
| `/api/files/:file_id` | `GET` | скачивание |
| `/api/workspaces/:id/approvals?status=pending` | `GET` | catchup pending approvals при reload |
| `/api/approvals/:id/decide` | `POST { decision }` | approve / deny / always — общий с TG-кнопками |

WS-protocol (extends `packages/shared/src/protocol.ts`):

- `message.appended` — новое сообщение или tool-event (с полем `kind: 'message' | 'tool'`).
- `message.updated` — edit (для прогресс-сообщений Claude).
- `approval.pending` / `approval.resolved` — для inline-карточек.
- `status.update` — уже есть, переиспользуется для live-pill.

### 3.3 Shared (`packages/shared`)

Добавляются типы:
- `ChatMessage` (direction, source, text, attachments, agent, ts, correlation_id)
- `ToolEvent` (tool_name, args_summary, status, duration_ms, agent, correlation_id)
- `ChatAttachment` (file_id, mime, size, name, thumb_url?)
- `ApprovalPrompt` (id, tool, params_preview, version)
- `ChatPage` (items, next_cursor)
- `ChatWsEvent` (discriminated union)

Runtime-валидация — `valibot` (минимальный footprint).

## 4. Data flow

### 4.1 Открытие вкладки
```
Chat mount
  → useChatHistory.load(workspace_id, cursor=null)
       GET /api/workspaces/:id/messages?limit=50
  → LiveClient уже подписан на ws?workspace=:id
  → store: { messages: [...], pendingApprovals: [...] }
```

### 4.2 Send из miniapp
```
Composer.send(text, attachments[])
  ├─ для каждого attachment: POST /api/uploads → file_id
  └─ optimistic append { id: tmp_uuid, status: 'sending' }
       POST /api/workspaces/:id/send { text, attachments, correlation_id }
       daemon:
         1. INSERT messages (direction='inbound', source='miniapp')
         2. дублирует в TG (sendMessage / sendDocument), помечает echo
         3. диспатчит в MCP-сервер целевого workspace через тот же channel-механизм
         4. WS broadcast message.appended (с реальным id)
       ← 200 { id, ts }
```

### 4.3 Claude → user
```
mcp__telegram__reply → MCP → WS daemon
  → daemon: POST в TG + INSERT messages (outbound, agent=…) + WS broadcast

mcp__telegram__status → daemon: WS status.update
  → LivePill обновляет «сейчас»
  → tool-event записывается в SQLite (для хроники в ленте)
```

### 4.4 Approval flow
```
PreToolUse hook → daemon:
  INSERT approvals(status=pending) + WS approval.pending
  → ApprovalCard inline в ленте + бейдж на Status

User тап Approve/Deny → POST /api/approvals/:id/decide
  → UPDATE approvals + резолв hook'а + WS approval.resolved
  → карточка readonly, бейдж снимается

Race с TG-кнопкой → 409 → UI «decided in Telegram»
```

### 4.5 Pagination & reconnect
```
Scroll near top → useChatHistory.loadMore() → GET /messages?cursor=<oldest>
WS disconnect → backoff (LiveClient уже умеет)
WS reconnect → subscribe { last_seen_id }
  daemon шлёт missed events; если gap слишком большой — клиент полностью перезагружает страницу
```

## 5. Error handling

### Сеть
- WS reconnect — backoff + catchup по `last_seen_id`. Полоска «Reconnecting» в шапке.
- HTTP 5xx — retry экспоненциально (3 попытки), потом ошибка в UI.

### Send
- Optimistic + rollback по `correlation_id` (uuid v4 на клиенте, daemon идемпотентен).
- Offline outbox — хранится в `localStorage`, отправляется при reconnect.

### Загрузки
- Лимит размера — `max_upload_bytes` (default 50 MB).
- Прогресс per-file, отмена per-file.
- Mime check на клиенте (опционально) и daemon (обязательно, magic bytes).

### Markdown / XSS
- Pipeline: `marked` (GFM) → `DOMPurify` (strict allowlist) → `shiki` для code.
- Allowlist тегов: `a, p, ul, ol, li, code, pre, blockquote, h1-6, table, thead, tbody, tr, td, th, img, hr, br, em, strong, del, input[type=checkbox][disabled]`.
- `<a>` — только `https://`, `target=_blank`, `rel="noopener noreferrer"`.
- `<img>` — только src на наш `/api/files/...` (origin whitelist).
- `shiki` — статический theme JSON, динамический import.

### Approvals
- Versioned: `approval.pending` несёт `version`, decide возвращает 409 если резолв уже был.
- Catchup на mount: `GET /api/workspaces/:id/approvals?status=pending`.

### Workspace switch
- `unsubscribe` старого workspace, `AbortController.abort()` для in-flight HTTP, чистка store.
- Composer-черновик per-workspace в `localStorage`.

### Длинные сообщения
- Daemon чанкует исходящие в TG (4096 chars). В miniapp одним пузырём с `max-height` + «Show more».

### Шум tool-чипов
- Подряд идущие чипы одного `tool_name` от одного `agent` сворачиваются: `Read × 4 (1.2s)`. Тап разворачивает.

### Empty states
- Нет истории — «Здесь пусто. Напиши Claude или подожди событий».
- Daemon offline — «Daemon offline» + кнопка «Reconnect».

## 6. Тестирование

### Backend (bun-test, реальная SQLite)
- `tests/http-messages.test.ts` — пагинация, cursor, неверный JWT.
- `tests/http-send.test.ts` — INSERT, dual-write в TG, dispatch в MCP-канал, idempotency по `correlation_id`.
- `tests/http-uploads.test.ts` — лимит, mime-валидация, round-trip через `/api/files/:id`.
- `tests/http-approvals.test.ts` — decide approve/deny/always, 409 на double-decide, синхронизация с TG.
- `tests/ws-events.test.ts` — broadcast, `last_seen_id` catchup, race на reconnect.

### Shared
- `tests/protocol.test.ts` — runtime-валидация WS-events через `valibot`.

### Frontend (vitest + @testing-library/react)
- `MarkdownView.test.tsx` — sanitize, ссылки/картинки whitelist.
- `agentColor.test.ts` — детерминизм.
- `useChatHistory.test.tsx` — merge SQLite + WS, идемпотентность.
- `useChatSend.test.tsx` — optimistic / replace / fail.
- `Composer.test.tsx` — attach лимит, partial upload фейл блокирует send.

### Integration (`mock-socket` + MSW)
- `chat-flow.test.tsx` — полный сценарий: история → send → optimistic → confirm → reply → tool-chip → approval → decide.

### Visual sanity (Playwright)
- 2 snapshot-сценария: light + dark TG-theme, типичная лента.

### E2E
- Расширить `tests/e2e-smoke.test.ts` сценарием TG-stub → miniapp видит → ответил из miniapp → видно в TG-stub.

### TDD-порядок реализации каждого slice
1. Тест на shared-тип / сериализатор
2. Тест на daemon-endpoint
3. Тест на frontend-hook
4. Тест на компонент
5. Реализация

## 7. MVP scope

### В MVP
1. Все эндпоинты §3.2.
2. Все WS-events §3.2.
3. SQLite-миграции для messages + tool_events (если ещё нет).
4. Все frontend-компоненты §3.1.
5. Light/dark theme.
6. Тесты §6.

### Не в MVP (явно отложено)
- Aggregated view по всем workspace (только текущий).
- Search.
- Editing своих сообщений.
- Voice / video отдельной обработкой.
- Streaming token-by-token reply.
- Push notifications.
- Bulk approval actions.

## 8. Риски и митигации

| Риск | Митигация |
|---|---|
| `Telegram.WebApp.themeParams` варьируется по клиентам | Защитный fallback, читаем фиксированный set ключей с дефолтами |
| Полный GFM + sanitize — большой бандл | `marked` + `dompurify` ≈ 70 KB gz; `shiki` динамический import |
| Echo-loop при двойной записи в TG | Daemon помечает свои echoes, не реrouting |
| Approval race TG vs miniapp | 409 + UI «decided in TG» |
| Большие upload через tunnel | Hard-cap 50 MB на v1, чанкованный upload — v2 |
| GFM `<img>` утечки | DOMPurify + whitelist origin (`/api/files/...`) |

## 9. План разбиения для writing-plans

Пять тематических slice'ов в порядке зависимости:

1. **Schema & shared types** — миграции SQLite (`messages`, `tool_events`, опционально), типы в `packages/shared`, протокольные WS-event'ы, runtime-валидация через `valibot`.
2. **Daemon endpoints + WS broadcast** — `GET /messages`, `POST /send`, `POST /uploads`, `GET /files/:id`, новые WS-event'ы. Расширение существующего routing'а inbound.
3. **Approval pipeline integration** — `POST /approvals/:id/decide` (объединение с TG-кнопками), `approval.pending`/`resolved` broadcast, `GET /approvals?status=pending` catchup, hook в существующий approvals-модуль.
4. **Frontend chat shell** — `Chat.tsx`, `MessageFeed`, `MessageBubble`, `ToolChip`, `LivePill`, `AgentPill`, `useChatHistory`, `useChatSend`, theme-binding. Без attach/approval (заглушки).
5. **Frontend attachments + approvals + markdown polish** — `Composer attach`, `AttachmentTile`, `ApprovalCard`, `MarkdownView` с GFM/sanitize/shiki, badge на Status иконке.

Каждый slice = свой PR, свои тесты, ревью.
