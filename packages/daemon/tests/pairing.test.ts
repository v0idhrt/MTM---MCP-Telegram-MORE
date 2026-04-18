import { expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { PairingService } from "../src/pairing";

let svc: PairingService;
let allow: AllowlistRepo;
let cfg: ConfigRepo;

beforeEach(() => {
  const db = new Database(":memory:");
  runMigrations(db);
  allow = new AllowlistRepo(db);
  cfg = new ConfigRepo(db);
  svc = new PairingService(allow, cfg);
});

test("issueCode returns 6-char code and stores it for user", () => {
  const code = svc.issueCode({ userId: 10, username: "alice" });
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  const same = svc.issueCode({ userId: 10, username: "alice" });
  expect(same).toBe(code);
});

test("redeem adds user as owner on first redeem and switches policy to allowlist", () => {
  const code = svc.issueCode({ userId: 10, username: "alice" });
  const r = svc.redeem(code);
  expect(r.ok).toBe(true);
  expect(allow.has(10)).toBe(true);
  expect(allow.list()[0]!.role).toBe("owner");
  expect(cfg.get("policy")).toBe("allowlist");
});

test("redeem twice with same code fails second time", () => {
  const code = svc.issueCode({ userId: 10 });
  svc.redeem(code);
  const r = svc.redeem(code);
  expect(r.ok).toBe(false);
});

test("subsequent users redeemed as 'user', not 'owner'", () => {
  svc.redeem(svc.issueCode({ userId: 10 }));
  svc.redeem(svc.issueCode({ userId: 20 }));
  expect(allow.list().find((e) => e.tg_user_id === 20)?.role).toBe("user");
});
