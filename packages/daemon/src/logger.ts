import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const LOG_PATH = `${process.env.HOME}/.mcp-tg/logs/daemon.log`;

export const log = {
  info(msg: string, meta?: Record<string, unknown>) {
    write("INFO", msg, meta);
  },
  warn(msg: string, meta?: Record<string, unknown>) {
    write("WARN", msg, meta);
  },
  error(msg: string, meta?: Record<string, unknown>) {
    write("ERROR", msg, meta);
  },
};

function write(
  level: string,
  msg: string,
  meta?: Record<string, unknown>,
): void {
  mkdirSync(dirname(LOG_PATH), { recursive: true });
  const line =
    JSON.stringify({ ts: new Date().toISOString(), level, msg, ...meta }) + "\n";
  process.stdout.write(line);
  appendFileSync(LOG_PATH, line);
}
