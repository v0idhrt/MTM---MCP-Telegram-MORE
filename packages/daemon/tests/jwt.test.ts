import { expect, test } from "bun:test";
import { JwtService } from "../src/auth/jwt";

test("sign + verify roundtrip", async () => {
  const svc = new JwtService("super-secret-32-bytes-minimum-length");
  const token = await svc.sign({ user_id: 42, role: "owner" });
  const payload = await svc.verify(token);
  expect(payload?.user_id).toBe(42);
  expect(payload?.role).toBe("owner");
});

test("verify rejects tampered token", async () => {
  const svc = new JwtService("super-secret-32-bytes-minimum-length");
  const token = await svc.sign({ user_id: 42, role: "owner" });
  const payload = await svc.verify(token + "junk");
  expect(payload).toBeNull();
});

test("verify rejects token signed with other secret", async () => {
  const a = new JwtService("secret-a-32-bytes-xxxxxxxxxxxxxxxx");
  const b = new JwtService("secret-b-32-bytes-xxxxxxxxxxxxxxxx");
  const t = await a.sign({ user_id: 1, role: "user" });
  expect(await b.verify(t)).toBeNull();
});
