import type { Database } from "bun:sqlite";
import { ToolEventsRepo } from "./tool-events";

const DAY_MS = 24 * 60 * 60 * 1000;

export function runToolEventsCleanup(db: Database, ttlDays: number): number {
  const cutoff = Date.now() - ttlDays * DAY_MS;
  return new ToolEventsRepo(db).deleteOlderThan(cutoff);
}

export function startToolEventsCleanupCron(
  db: Database,
  ttlDays: number,
  intervalMs = 60 * 60 * 1000,
): { stop: () => void } {
  const tick = () => {
    try {
      runToolEventsCleanup(db, ttlDays);
    } catch (err) {
      console.error("[tool-events-cleanup]", err);
    }
  };
  tick();
  const id = setInterval(tick, intervalMs);
  return { stop: () => clearInterval(id) };
}
