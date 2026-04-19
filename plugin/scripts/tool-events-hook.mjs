#!/usr/bin/env node
// Dispatches PreToolUse / PostToolUse / SubagentStop hook payloads from Claude Code
// into the mcp-telegram daemon's /api/hook/tool-events endpoint.
// Same workspace_slug convention as post-tool-use-tasks-hook.mjs.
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
  if (!payload) return;

  const event = payload.hook_event_name;
  if (event !== "PreToolUse" && event !== "PostToolUse" && event !== "SubagentStop") return;

  const cwd = String(payload.cwd ?? process.cwd());
  const workspace_slug = computeWorkspaceSlug(cwd);
  const session_id = String(payload.session_id ?? "");
  if (!session_id) return;

  const body = {
    event,
    workspace_slug,
    session_id,
    parent_session_id: payload.parent_session_id ?? null,
    agent_label: payload.subagent_type ?? payload.tool_input?.subagent_type ?? null,
    tool_name: payload.tool_name,
    tool_use_id: payload.tool_use_id,
    tool_input: payload.tool_input,
    tool_response: payload.tool_response,
    duration_ms: payload.duration_ms,
    timestamp: Date.now(),
    stop_reason: payload.stop_reason,
    total_tool_calls: payload.total_tool_calls,
  };

  try {
    await fetch(`http://127.0.0.1:${port}/api/hook/tool-events`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mcp-tg-hook-token": token,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    process.stderr.write(`mcp-tg tool-events hook: ${String(e)}\n`);
  }
}

main();
