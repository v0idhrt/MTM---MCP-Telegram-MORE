import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DEFAULT_IDLE_MS = 10 * 60 * 1000;

export function trySpawnDaemon(): boolean {
  const entry = resolve(import.meta.dir, "../../daemon/src/index.ts");
  if (!existsSync(entry)) return false;

  const logDir = join(homedir(), ".mcp-tg", "logs");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, "daemon.log");
  const fd = openSync(logPath, "a");

  const env = {
    ...process.env,
    MCP_TG_IDLE_TIMEOUT_MS:
      process.env.MCP_TG_IDLE_TIMEOUT_MS ?? String(DEFAULT_IDLE_MS),
  };
  const child = spawn("bun", ["run", "--silent", entry], {
    detached: true,
    stdio: ["ignore", fd, fd],
    env,
  });
  child.unref();
  return true;
}
