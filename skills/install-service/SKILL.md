---
name: mcp-telegram-install-service
description: Install a systemd --user service for the mcp-telegram daemon so it starts on login.
---

# Install systemd user service

Copies `scripts/systemd-user.service.tpl` to `~/.config/systemd/user/mcp-telegram.service` after templating the repo path, runs `systemctl --user daemon-reload && systemctl --user enable --now mcp-telegram.service`.

macOS and Windows: skill refuses with instructions to use launchd / Task Scheduler manually (out of MVP scope).
