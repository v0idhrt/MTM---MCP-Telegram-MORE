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
