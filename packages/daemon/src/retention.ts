import type { Database } from "bun:sqlite";
import { ConfigRepo } from "./db/config";
import { StatusEventsRepo } from "./db/status-events";

export function runRetention(db: Database): number {
  const cfg = new ConfigRepo(db);
  const days = parseInt(cfg.get("status_retention_days") ?? "30", 10);
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  return new StatusEventsRepo(db).purgeOlderThan(cutoff);
}
