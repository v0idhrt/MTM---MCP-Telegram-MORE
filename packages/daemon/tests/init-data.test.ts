import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { validateInitData } from "../src/auth/init-data";

function signInitData(params: Record<string, string>, botToken: string): string {
  const dataCheckString = Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const usp = new URLSearchParams({ ...params, hash });
  return usp.toString();
}

test("validateInitData accepts valid data", () => {
  const token = "123:abc";
  const raw = signInitData(
    {
      user: JSON.stringify({ id: 42, username: "foo" }),
      auth_date: String(Math.floor(Date.now() / 1000)),
    },
    token,
  );
  const r = validateInitData(raw, token, 60 * 60);
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.user.id).toBe(42);
    expect(r.user.username).toBe("foo");
  }
});

test("rejects tampered hash", () => {
  const token = "123:abc";
  const raw = signInitData(
    { user: JSON.stringify({ id: 1 }), auth_date: "1000" },
    token,
  ).replace(/hash=[^&]+/, "hash=deadbeef");
  const r = validateInitData(raw, token, 60 * 60);
  expect(r.ok).toBe(false);
});

test("rejects stale auth_date beyond max age", () => {
  const token = "123:abc";
  const raw = signInitData(
    {
      user: JSON.stringify({ id: 1 }),
      auth_date: String(Math.floor(Date.now() / 1000) - 7200),
    },
    token,
  );
  const r = validateInitData(raw, token, 3600);
  expect(r.ok).toBe(false);
});
