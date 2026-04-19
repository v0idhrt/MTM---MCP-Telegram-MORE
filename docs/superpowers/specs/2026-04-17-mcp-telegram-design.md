# MCP Telegram — дизайн

**Дата:** 2026-04-17
**Статус:** принято к реализации

## 1. Цель

Построить собственный MCP-сервер и плагин Claude Code для интеграции с Telegram, который даёт:
- двусторонний чат с ботом из любого TG-клиента;
- MiniApp внутри Telegram с вкладками (Status / Chat / Tasks), расширяемой инкрементально;
- live-видимость того, что делает Claude (в т.ч. иерархию subagent'ов) через структурированные статус-события;
- поддержку нескольких параллельных сессий Claude Code (воркспейсов).

Итоговый продукт — коллаборационный интерфейс "Claude на телефоне": видеть статус и общаться с Claude Code из любой точки, не возвращаясь к терминалу.

## 2. Не-цели (вне скоупа)

- История сообщений TG старше старта бота — Bot API её не отдаёт, не пытаемся обходить.
- Multi-tenant хостинг на публичном сервере — остаёмся локальным демоном за tunnel'ом.
- Поддержка групповых чатов TG — MVP только DM.
- Замена/форк официального `telegram@claude-plugins-official`: проект самостоятелен, с ним может сосуществовать (разные токены ботов), но не зависит от его кода.

## 3. Топология

Три зоны:

1. **Telegram Cloud** — Bot API (long-polling) и MiniApp web-view.
2. **Локальная машина**:
   - **Демон** (единственный экземпляр): TG-бот, HTTP+WS сервер, MiniApp static serve, SQLite, tunnel child process.
   - **MCP-серверы** (N штук, по одному на активную Claude-сессию): тонкие stdio-процессы, подключаются к демону по WS.
3. **Браузер Telegram** — MiniApp (React SPA), ходит в демон через tunnel.

Демон — единственный долгоживущий "мозг" системы и единственная точка правды. MCP-сервера — тонкие клиенты, подключающиеся к демону на время жизни Claude-сессии.

## 4. Потоки данных

| Поток | Маршрут |
|---|---|
| Пользователь → Claude | TG сообщение → Bot API → Bot (в демоне) → routing по workspace (см. §6.3) → WS-пуш в MCP-сервер целевой сессии → Claude получает через `--channels` механизм с тегом `<channel source="telegram" chat_id="…" message_id="…" user="…" ts="…">` (тот же формат, что у офф-плагина) |
| Claude → Пользователь | Claude вызывает `mcp__telegram__reply` → MCP-сервер → WS → демон → Bot API (TG) + WS broadcast (подписанным MiniApp) |
| Claude → MiniApp Status | Claude вызывает `status` → MCP-сервер → WS → демон сохраняет в SQLite + рассылает WS-подписчикам |
| MiniApp ↔ демон | MiniApp делает `GET /api/workspaces`, `GET /api/workspaces/:id/status`, подписывается на `WS /ws?workspace=:id`. Auth — Telegram `initData` + short-lived JWT от демона. |

## 5. Tunnel — pluggable провайдеры

Зашивание конкретного провайдера недопустимо. Интерфейс:

```ts
interface TunnelProvider {
  name: string
  start(localPort: number): Promise<void>
  getPublicUrl(): Promise<string>
  onUrlChange(cb: (url: string) => void): void
  stop(): Promise<void>
}
```

Провайдеры в v1:

| Provider | Child? | URL | Когда |
|---|---|---|---|
| `cloudflared` (default) | да | ephemeral `*.trycloudflare.com` | без аккаунтов, бесплатно |
| `ngrok` | да | ephemeral (или статический на платном) | популярный, нужен authtoken |
| `tailscale-funnel` | да | стабильный | у пользователя есть Tailscale |
| `localtunnel` | да | ephemeral | fallback без аккаунтов |
| `manual` | нет | из `config.tunnel_url` | свой VPS/nginx/named-tunnel |
| `none` | нет | — | без MiniApp (только TG-чат, для CI) |

Выбор — в `config.tunnel_provider`. На смену URL демон обновляет BotFather-регистрацию MiniApp (`setChatMenuButton`) и рассылает новый URL подключённым WS-клиентам.

Бинарники (cloudflared/ngrok) демон не устанавливает — `configure`-скилл показывает доступные в системе и даёт инструкции по установке.

## 6. MCP-инструменты

Все tools доступны и main Claude, и subagent'ам (через тот же MCP-сервер сессии).

| Tool | Аргументы | Назначение |
|---|---|---|
| `reply` | `chat_id`, `text`, `reply_to?`, `files?[]`, `agent?` | Отправить сообщение в TG. Авточанкинг длинного текста. Изображения → photo, прочее → document. Возвращает массив `tg_message_id`. |
| `edit_message` | `chat_id`, `message_id`, `text`, `agent?` | Редактировать своё сообщение (для прогресса). Только свои. |
| `react` | `chat_id`, `message_id`, `emoji`, `agent?` | Эмоджи-реакция, whitelist Telegram. |
| `download_attachment` | `file_id` | Скачать файл, прислать локальный путь для `Read`. |
| `status` | `phase` (`start`\|`progress`\|`waiting`\|`done`\|`error`), `title`, `detail?`, `progress?` (0..1), `tags?[]`, `correlation_id?`, `agent?`, `parent_agent?` | **Структурированное событие для MiniApp Status**. Главная новая фича. |

### Subagent-identification (v1)

Поле `agent` — явное, подставляется main/subagent'ом. По умолчанию `"main"`. Skill-документ плагина инструктирует сабагентов проставлять своё имя при вызове `reply`/`status`. Автоматическое correlation через token — в v2.

### 6.3 Inbound — `--channels` bridge и routing воркспейсов

Используется тот же Claude Code механизм `--dangerously-load-development-channels`, что у офф-плагина. Плагин регистрируется как channel source, пользователь запускает `claude --dangerously-load-development-channels plugin:mcp-telegram@…`, демон получает inbound TG-сообщения и маршрутизирует их в один конкретный workspace (см. ниже); MCP-сервер этой сессии получает WS-пуш и формирует channel-событие стандартного формата.

**Routing `chat_id → workspace`** (какая из N активных Claude-сессий получает сообщение):

- В `config.default_workspace` хранится id текущего целевого воркспейса (источник правды).
- Менеджмент выбора:
  - **В MiniApp**: селектор "Workspace" в шапке — клик меняет `default_workspace`.
  - **В TG-чате**: команда `/ws <workspace-slug>` — то же самое, для сценариев без MiniApp.
  - **Авто**: если активен ровно один workspace, он автоматически становится default'ом.
- Если сообщение приходит, а `default_workspace` пуст или указывает на offline-воркспейс, бот отвечает: "Нет активной Claude-сессии. Запустите `claude --dangerously-load-development-channels plugin:mcp-telegram@…` или выберите воркспейс в MiniApp."
- Inbound отправляется только в **один** workspace (broadcast на все — вне MVP).

## 7. Модель данных (SQLite, `~/.mcp-tg/data.db`)

Миграции: `packages/daemon/src/db/migrations/NNN_*.sql`, применяются при старте демона, версия в `config.schema_version`.

```sql
workspaces
  id TEXT PRIMARY KEY              -- см. §7.1 "Slug воркспейса"
  name TEXT                         -- человеческое имя (basename папки, уникализируется при коллизии)
  project_path TEXT UNIQUE          -- абсолютный путь
  session_token TEXT                -- random UUID, генерируется MCP-сервером при connect; NULL = offline
  last_seen_at INTEGER
  created_at INTEGER

messages
  id INTEGER PRIMARY KEY AUTOINCREMENT
  workspace_id TEXT REFERENCES workspaces(id)
  direction TEXT NOT NULL          -- 'inbound' | 'outbound'
  chat_id TEXT NOT NULL
  tg_message_id INTEGER
  text TEXT
  files_json TEXT                   -- JSON массив метаданных
  agent TEXT                        -- outbound only
  reply_to_tg_id INTEGER
  created_at INTEGER NOT NULL

status_events
  id INTEGER PRIMARY KEY AUTOINCREMENT
  workspace_id TEXT REFERENCES workspaces(id)
  correlation_id TEXT               -- группирует start→…→done
  agent TEXT NOT NULL
  parent_agent TEXT
  phase TEXT NOT NULL               -- start|progress|waiting|done|error
  title TEXT NOT NULL
  detail TEXT
  progress REAL                     -- NULL или 0..1
  tags_json TEXT
  created_at INTEGER NOT NULL

allowlist
  tg_user_id INTEGER PRIMARY KEY
  username TEXT
  role TEXT NOT NULL                -- 'owner' | 'user'
  added_at INTEGER

config
  key TEXT PRIMARY KEY
  value TEXT
```

Индексы: `idx_messages_workspace`, `idx_status_workspace_created`, `idx_status_correlation`.

### 7.1 Slug воркспейса

`workspaces.id` = `kebab(basename(project_path)) + "-" + substr(sha256(project_path), 0, 6)` — короткий префикс 6 hex-символов защищает от коллизий при одинаковых именах папок в разных местах (напр., `~/work/frontend` и `~/projects/frontend`). Пример: `frontend-a3f91c`. Slug стабилен для данного пути — переезд папки требует ручной миграции (выходит за MVP).

### Retention
- `messages` — хранятся вечно; пользовательская команда очистки — backlog.
- `status_events` — 30 дней по умолчанию (`config.status_retention_days`), фоновая джоба в демоне чистит ежесуточно.
- Логи демона и MCP-серверов — файлы в `~/.mcp-tg/logs/`, ротация по размеру (10 MB × 5 файлов).

## 8. Auth

### Bot token
В `~/.mcp-tg/.env`:
```
TELEGRAM_BOT_TOKEN=123456:ABC...
```
Ставится командой `/mcp-telegram:configure <token>`. Переменная окружения shell имеет приоритет над файлом.

### Access control
- `config.policy`: `pairing` (default для первого запуска) | `allowlist` | `open` (не рекомендуется).
- **Pairing-flow**: незнакомый DM → бот отвечает 6-значным кодом → юзер в Claude выполняет `/mcp-telegram:access pair <code>` → демон добавляет `user_id` в `allowlist` с `role='owner'` и переключает policy в `allowlist`.

### MiniApp
- `Telegram.WebApp.initData` валидируется HMAC-SHA256 от `bot_token` по спецификации TG.
- После валидации — короткоживущий JWT (15 мин, HS256), обновляется при активности.
- Каждый HTTP/WS-запрос к демону из MiniApp требует валидного JWT.

## 9. Lifecycle

### Демон
- Запуск: `bun run daemon` (foreground, логи в stdout + файл).
- Рекомендованная установка: `systemd --user` unit (шаблон в `scripts/systemd-user.service.tpl`, активация — `/mcp-telegram:install-service`).
- Порт: дефолт `17080`, слушает `127.0.0.1` — снаружи только через tunnel.
- Lock: `~/.mcp-tg/daemon.lock`. Второй запуск отказывается.
- Graceful shutdown: SIGTERM → закрыть WS, остановить tunnel child, закрыть SQLite, exit.

### MCP-сервер (per session)
- Stdio-процесс, запускается Claude Code по декларации в `.mcp.json` плагина.
- При старте: вычисляет `workspace_slug` из `cwd` (§7.1), генерирует `session_token` (UUID v4), подключается к демону через `ws://127.0.0.1:17080/mcp?workspace=<slug>&token=<session_token>&path=<abs_cwd>`.
- Демон на WS-connect: upsert `workspaces` (создать или обновить `project_path`, `last_seen_at`, `session_token`). Если уже есть активная сессия с тем же slug — новая вытесняет старую (старая WS закрывается с кодом 4001, её MCP-сервер переходит в degraded).
- Если демон не запущен — MCP-tools возвращают ошибку с инструкцией по запуску. Сервер не крашится, остаётся в degraded-режиме, пробует reconnect с экспоненциальным бэкоффом (1s → 30s cap).
- При выходе Claude — WS закрывается, демон помечает `workspaces.session_token=NULL`.

## 10. Структура репозитория

```
mcp_telgram/
├── .claude-plugin/plugin.json
├── .mcp.json
├── package.json                        # Bun workspaces monorepo
├── tsconfig.json
├── packages/
│   ├── daemon/
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── bot.ts                  # grammY
│   │   │   ├── http.ts                 # Hono: /api + /ws + static MiniApp
│   │   │   ├── ws-hub.ts
│   │   │   ├── workspaces.ts
│   │   │   ├── auth.ts
│   │   │   ├── pairing.ts
│   │   │   ├── db/
│   │   │   │   ├── schema.ts
│   │   │   │   └── migrations/
│   │   │   └── tunnel/
│   │   │       ├── provider.ts
│   │   │       ├── cloudflared.ts
│   │   │       ├── ngrok.ts
│   │   │       ├── tailscale.ts
│   │   │       ├── localtunnel.ts
│   │   │       ├── manual.ts
│   │   │       └── none.ts
│   │   └── tests/
│   ├── mcp-server/
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── daemon-client.ts
│   │   │   ├── channel.ts              # inbound через --channels
│   │   │   └── tools/
│   │   │       ├── reply.ts
│   │   │       ├── edit_message.ts
│   │   │       ├── react.ts
│   │   │       ├── download_attachment.ts
│   │   │       └── status.ts
│   │   └── tests/
│   ├── miniapp/
│   │   ├── src/
│   │   │   ├── main.tsx
│   │   │   ├── App.tsx
│   │   │   ├── tabs/
│   │   │   │   ├── Status.tsx
│   │   │   │   ├── Chat.tsx            # v2 заглушка
│   │   │   │   └── Tasks.tsx           # v3 заглушка
│   │   │   ├── lib/
│   │   │   │   ├── tg.ts
│   │   │   │   ├── api.ts
│   │   │   │   └── ws.ts
│   │   │   └── ui/
│   │   └── vite.config.ts
│   └── shared/
│       └── src/
│           ├── protocol.ts             # WS + HTTP типы
│           └── status.ts
├── skills/
│   ├── configure/SKILL.md              # /mcp-telegram:configure <token>
│   └── access/SKILL.md                 # /mcp-telegram:access <pair|list|policy>
├── scripts/
│   ├── systemd-user.service.tpl
│   └── install-service.sh
└── README.md
```

Monorepo на Bun workspaces — единый `package.json` в корне, пакеты ссылаются друг на друга по name. `packages/shared` импортируется и из daemon, и из mcp-server, и из miniapp — один источник типов для протокола.

## 11. MVP (v1) — definition of done

### Поведение
1. Демон стартует, поднимает HTTP+WS+Bot+tunnel, регистрирует MiniApp в BotFather.
2. Плагин ставится в Claude Code; во всех сессиях доступны MCP-tools `reply`/`edit_message`/`react`/`download_attachment`/`status`.
3. DM-pairing работает: первый DM → 6-значный код → `/mcp-telegram:access pair <code>` → allowlist.
4. Inbound TG-сообщение от allowlisted юзера доходит до Claude через `--channels` с тегом `<channel source="telegram" workspace="…">`.
5. Claude отвечает через `reply` — пользователь видит в TG.
6. Claude шлёт `status` события — MiniApp Status tab показывает live-дерево (main + subagents) с фазами и прогрессом.
7. MiniApp открывается из меню бота, валидирует initData, показывает селектор воркспейсов + Status tab для выбранного.
8. При отсутствии демона MCP-tools возвращают понятную ошибку с инструкцией запуска; MCP-сервер не крашится и автоматически reconnect'ится при появлении демона.

### Технические чеклисты
- Юнит-тесты: `workspaces`, `auth`, `db` (миграции + CRUD), tunnel-адаптеры с моками child processes.
- Интеграционный тест: поднять демон, послать моковый TG-update, проверить маршрутизацию в workspace + outbound reply.
- Smoke-тест MiniApp: Playwright по tunnel-URL с моковым initData — открывает Status tab, видит события.

## 12. Backlog (после v1)

**v2:**
- MiniApp Chat tab (syntax-highlight, inline diff, confirm-кнопки).
- Автоматические `status`-события через MCP-хуки (перехват tool call) — без ручных вызовов Claude.
- Agent correlation token — автоматическая иерархия сабагентов без ручного `agent:` поля.
- Named Cloudflare tunnel (стабильный URL с аккаунтом).

**v3:**
- MiniApp Tasks tab с двусторонней синхронизацией TodoWrite.
- Поддержка групповых TG-чатов с детекцией упоминаний.
- Pushes при смене фазы (дубль TG-уведомления как нативный MiniApp push).

**Nice-to-have:**
- Команда очистки `messages` через скилл.
- Multi-user режим (несколько разработчиков на один демон, раздельные воркспейсы).
- Custom domain для MiniApp.

## 13. Риски и открытые вопросы

- **`--channels` механизм** внутри Claude Code — не полностью документирован публично, реализация может требовать имитации протокола офф-плагина (подсматривание в их `server.ts`). Если API каналов поменяется — мы сломаемся.
- **Ephemeral URL cloudflared** меняется при каждом рестарте демона — пользователю придётся переоткрывать MiniApp. Для v1 приемлемо; v2 даёт named tunnel.
- **Лимиты Bot API** (30 сообщений/сек на бот). При бурных статус-апдейтах можем упереться — вводим debounce на outbound `reply`/`edit_message`, агрегируем в статусы.
- **initData secret rotation** — при смене `TELEGRAM_BOT_TOKEN` все активные JWT MiniApp становятся невалидными. Приемлемое поведение, документируем.
