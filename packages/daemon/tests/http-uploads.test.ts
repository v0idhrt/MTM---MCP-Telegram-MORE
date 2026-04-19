import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMigrations } from "../src/db/migrations";
import { JwtService } from "../src/auth/jwt";
import { UploadsService } from "../src/uploads";
import { uploadsRoutes } from "../src/http/routes-uploads";
import { filesRoutes } from "../src/http/routes-files";

describe("uploads + files", () => {
  let db: Database, dir: string, app: Hono, token: string;
  beforeEach(async () => {
    db = new Database(":memory:");
    runMigrations(db);
    dir = mkdtempSync(join(tmpdir(), "ut-"));
    const jwt = new JwtService("s");
    token = await jwt.sign({ user_id: 1, role: "user" });
    const svc = new UploadsService({ db, dir, maxBytes: 1024 });
    app = new Hono()
      .route("/api", uploadsRoutes({ jwt, svc }))
      .route("/api", filesRoutes({ jwt, svc }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("upload then download round-trip", async () => {
    const fd = new FormData();
    fd.set("file", new File([new Uint8Array([7, 7, 7])], "z.bin"));
    const up = await app.fetch(new Request("http://t/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: fd,
    }));
    expect(up.status).toBe(200);
    const meta = await up.json();
    expect(meta.size).toBe(3);

    const dl = await app.fetch(new Request(`http://t/api/files/${meta.file_id}`, {
      headers: { authorization: `Bearer ${token}` },
    }));
    expect(dl.status).toBe(200);
    const buf = new Uint8Array(await dl.arrayBuffer());
    expect(Array.from(buf)).toEqual([7, 7, 7]);
  });
});
