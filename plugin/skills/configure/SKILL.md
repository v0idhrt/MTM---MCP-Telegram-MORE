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
