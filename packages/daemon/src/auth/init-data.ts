import { createHmac, timingSafeEqual } from "node:crypto";

export interface InitDataUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export type ValidationResult =
  | { ok: true; user: InitDataUser; authDate: number }
  | { ok: false; reason: string };

export function validateInitData(
  raw: string,
  botToken: string,
  maxAgeSec: number,
): ValidationResult {
  const params = new URLSearchParams(raw);
  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "no hash" };
  params.delete("hash");

  const pairs = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`);
  const dataCheckString = pairs.join("\n");

  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(dataCheckString).digest("hex");

  const hashBuf = Buffer.from(hash, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (hashBuf.length !== expBuf.length || !timingSafeEqual(hashBuf, expBuf)) {
    return { ok: false, reason: "bad hash" };
  }

  const authDate = parseInt(params.get("auth_date") ?? "0", 10);
  if (!authDate) return { ok: false, reason: "no auth_date" };
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec - authDate > maxAgeSec) return { ok: false, reason: "stale" };

  const userJson = params.get("user");
  if (!userJson) return { ok: false, reason: "no user" };
  const user = JSON.parse(userJson) as InitDataUser;

  return { ok: true, user, authDate };
}
