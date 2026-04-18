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

## Access management

The `/mcp-telegram:access` slash command manages pairing, the allowlist, and
policy. It talks to the running daemon over `127.0.0.1:17080/admin/*` using
a bearer token at `~/.mcp-tg/admin.token` (auto-generated on first boot,
mode 0600).

```bash
/mcp-telegram:access pair <CODE>          # redeem a 6-char code from the bot
/mcp-telegram:access list                 # show allowlist
/mcp-telegram:access remove <userId>      # drop a user
/mcp-telegram:access policy               # show current policy
/mcp-telegram:access policy allowlist     # set pairing|allowlist|open
```

Pair codes live only in the daemon's memory — if the daemon restarts, DM the
bot again for a fresh code.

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
