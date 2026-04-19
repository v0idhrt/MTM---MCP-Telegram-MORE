import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { JwtService } from "../src/auth/jwt";
import { miniApprovalsRoutes } from "../src/http/routes-approvals-mini";

describe("/api/approvals (jwt)", () => {
  it("decide returns 404 when nothing pending", async () => {
    const jwt = new JwtService("s");
    const token = await jwt.sign({ user_id: 1, role: "user" });
    const app = new Hono().route("/api", miniApprovalsRoutes({
      jwt,
      decide: () => false,
      listPending: () => [],
    }));
    const r = await app.fetch(new Request("http://t/api/approvals/x/decide", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow" }),
    }));
    expect(r.status).toBe(404);
  });

  it("decide returns 200 when service reports success", async () => {
    const jwt = new JwtService("s");
    const token = await jwt.sign({ user_id: 1, role: "user" });
    const app = new Hono().route("/api", miniApprovalsRoutes({
      jwt,
      decide: () => true,
      listPending: () => [{ id: "x", tool_name: "Bash" }],
    }));
    const r = await app.fetch(new Request("http://t/api/approvals/x/decide", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ decision: "deny" }),
    }));
    expect(r.status).toBe(200);
  });
});
