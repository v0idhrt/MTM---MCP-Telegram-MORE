import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMigrations } from "../src/db/migrations";
import { UploadsService } from "../src/uploads";

describe("UploadsService", () => {
  let dir: string;
  let db: Database;
  let svc: UploadsService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "up-"));
    db = new Database(":memory:");
    runMigrations(db);
    svc = new UploadsService({ db, dir, maxBytes: 1024 });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("stores a small file and reads it back", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "x.bin", { type: "application/octet-stream" });
    const meta = await svc.store(file, { origin: "miniapp" });
    expect(meta.size).toBe(3);
    const path = svc.pathOf(meta.file_id);
    expect(path).toBeTruthy();
    expect(statSync(path!).size).toBe(3);
  });

  it("rejects oversize files", async () => {
    const file = new File([new Uint8Array(2048)], "big.bin");
    await expect(svc.store(file, { origin: "miniapp" })).rejects.toThrow(/too large/i);
  });
});
