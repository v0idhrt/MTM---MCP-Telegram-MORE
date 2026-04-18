import { expect, test, beforeEach } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOrCreateAdminToken } from "../src/http/admin-token";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcp-tg-admin-"));
});

test("creates a hex token file with 0600 perms when missing", () => {
  const token = loadOrCreateAdminToken(dir);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  const path = join(dir, "admin.token");
  expect(readFileSync(path, "utf8").trim()).toBe(token);
  const mode = statSync(path).mode & 0o777;
  expect(mode).toBe(0o600);
});

test("reads existing token and does not overwrite it", () => {
  const path = join(dir, "admin.token");
  writeFileSync(path, "deadbeef\n", { mode: 0o600 });
  const token = loadOrCreateAdminToken(dir);
  expect(token).toBe("deadbeef");
});
