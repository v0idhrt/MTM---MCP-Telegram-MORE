import { existsSync, readFileSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function acquireLock(path: string): void {
  if (existsSync(path)) {
    const pid = parseInt(readFileSync(path, "utf8"), 10);
    try {
      process.kill(pid, 0);
      throw new Error(`daemon already running (pid=${pid})`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, String(process.pid));
}

export function releaseLock(path: string): void {
  try {
    unlinkSync(path);
  } catch {}
}
