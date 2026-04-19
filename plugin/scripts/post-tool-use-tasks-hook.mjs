#!/usr/bin/env node
// Canonical slug helper lives in `packages/shared/src/protocol.ts`
// (computeWorkspaceSlug). This script inlines a verbatim copy because it runs
// outside the monorepo's TS toolchain. If they drift, the shared helper wins —
// update this file to match.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

function computeWorkspaceSlug(cwd) {
  const base =
    cwd
      .split("/")
      .filter(Boolean)
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") ?? "";
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}

async function main() {
  const token = process.env.MCP_TG_HOOK_TOKEN;
  if (!token) return;
  const port = process.env.MCP_TG_DAEMON_PORT ?? "17080";

  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return;
  }
  if (!payload || payload.tool_name !== "TodoWrite") return;
  const todos = Array.isArray(payload.tool_input?.todos)
    ? payload.tool_input.todos
    : [];
  const tasks = todos.map((t) => ({
    id: String(t.id ?? ""),
    subject: String(t.content ?? t.subject ?? ""),
    status:
      t.status === "in_progress" || t.status === "completed"
        ? t.status
        : "pending",
  }));
  const cwd = String(payload.cwd ?? process.cwd());
  const workspace_slug = computeWorkspaceSlug(cwd);
  try {
    await fetch(`http://127.0.0.1:${port}/api/hook/tasks`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mcp-tg-hook-token": token,
      },
      body: JSON.stringify({ workspace_slug, tasks, ts: Date.now() }),
    });
  } catch (e) {
    process.stderr.write(`mcp-tg tasks hook: ${String(e)}\n`);
  }
}

main();
