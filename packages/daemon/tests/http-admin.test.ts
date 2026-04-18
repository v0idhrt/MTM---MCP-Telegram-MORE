import { expect, test } from "bun:test";
import { Hono } from "hono";
import { Database } from "bun:sqlite";
import { runMigrations } from "../src/db/migrations";
import { AllowlistRepo } from "../src/db/allowlist";
import { ConfigRepo } from "../src/db/config";
import { PairingService } from "../src/pairing";
import { adminRoutes } from "../src/http/routes-admin";

const TOKEN = "test-token";

function build() {
  const db = new Database(":memory:");
  runMigrations(db);
  const allow = new AllowlistRepo(db);
  const cfg = new ConfigRepo(db);
  const pairing = new PairingService(allow, cfg);
  const app = new Hono();
  app.route("/admin", adminRoutes({ pairing, allow, cfg, token: TOKEN }));
  return { app, allow, cfg, pairing };
}

test("rejects missing Authorization header with 401", async () => {
  const { app } = build();
  const res = await app.fetch(
    new Request("http://x/admin/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "ABCDEF" }),
    }),
  );
  expect(res.status).toBe(401);
});

test("rejects wrong bearer with 401", async () => {
  const { app } = build();
  const res = await app.fetch(
    new Request("http://x/admin/pair", {
      method: "POST",
      headers: {
        authorization: "Bearer nope",
        "content-type": "application/json",
      },
      body: JSON.stringify({ code: "ABCDEF" }),
    }),
  );
  expect(res.status).toBe(401);
});

test("POST /admin/pair redeems code and adds user to allowlist", async () => {
  const { app, pairing, allow } = build();
  const code = pairing.issueCode({ userId: 42, username: "bob" });
  const res = await app.fetch(
    new Request("http://x/admin/pair", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code }),
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ok: boolean; userId: number };
  expect(body.ok).toBe(true);
  expect(body.userId).toBe(42);
  expect(allow.has(42)).toBe(true);
});

test("POST /admin/pair returns 404 for unknown code", async () => {
  const { app } = build();
  const res = await app.fetch(
    new Request("http://x/admin/pair", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code: "ZZZZZZ" }),
    }),
  );
  expect(res.status).toBe(404);
});

test("GET /admin/allowlist returns allowlist entries", async () => {
  const { app, pairing } = build();
  const code = pairing.issueCode({ userId: 7, username: "alice" });
  pairing.redeem(code);
  const res = await app.fetch(
    new Request("http://x/admin/allowlist", {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    items: { tg_user_id: number; role: string }[];
  };
  expect(body.items.length).toBe(1);
  expect(body.items[0]!.tg_user_id).toBe(7);
  expect(body.items[0]!.role).toBe("owner");
});

test("DELETE /admin/allowlist/:userId removes the entry", async () => {
  const { app, pairing, allow } = build();
  const code = pairing.issueCode({ userId: 9, username: "carol" });
  pairing.redeem(code);
  expect(allow.has(9)).toBe(true);
  const res = await app.fetch(
    new Request("http://x/admin/allowlist/9", {
      method: "DELETE",
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
  );
  expect(res.status).toBe(200);
  expect(allow.has(9)).toBe(false);
});

test("GET /admin/policy returns current policy (default pairing)", async () => {
  const { app } = build();
  const res = await app.fetch(
    new Request("http://x/admin/policy", {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { policy: string };
  expect(body.policy).toBe("pairing");
});

test("POST /admin/policy sets policy when valid", async () => {
  const { app, cfg } = build();
  const res = await app.fetch(
    new Request("http://x/admin/policy", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ policy: "allowlist" }),
    }),
  );
  expect(res.status).toBe(200);
  expect(cfg.get("policy")).toBe("allowlist");
});

test("POST /admin/policy rejects invalid policy with 400", async () => {
  const { app } = build();
  const res = await app.fetch(
    new Request("http://x/admin/policy", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ policy: "wide-open" }),
    }),
  );
  expect(res.status).toBe(400);
});
