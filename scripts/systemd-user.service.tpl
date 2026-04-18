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
