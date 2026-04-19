import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

export interface DaemonEnv {
  botToken: string;
  port: number;
  dataDir: string;
  jwtSecret: string;
  hookToken: string | null;
  toolEventsTtlDays: number;
}

export function loadEnv(): DaemonEnv {
  const home = process.env.HOME;
  const dataDir = process.env.MCP_TG_DATA_DIR ?? `${home}/.mcp-tg`;
  const envFile = `${dataDir}/.env`;
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.+)$/);
      if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!;
    }
  }
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    throw new Error(`TELEGRAM_BOT_TOKEN is not set (add to ${envFile})`);
  }
  const port = parseInt(process.env.MCP_TG_PORT ?? "17080", 10);
  const jwtSecret =
    process.env.MCP_TG_JWT_SECRET ?? randomBytes(32).toString("hex");
  const hookToken = process.env.MCP_TG_HOOK_TOKEN ?? null;
  const toolEventsTtlDays = parseInt(process.env.MCP_TG_TOOL_EVENTS_TTL_DAYS ?? "7", 10);
  return { botToken, port, dataDir, jwtSecret, hookToken, toolEventsTtlDays };
}
