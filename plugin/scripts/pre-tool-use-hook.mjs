#!/usr/bin/env node
// PreToolUse hook — forwards tool-use decisions through the mcp-telegram daemon.
//
// stdin:  { tool_name, tool_input, session_id?, cwd? }
// stdout: hookSpecificOutput envelope with permission decision; if daemon is
//         unreachable or approvals are disabled we emit nothing and let the
//         normal Claude Code flow handle the prompt.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA_DIR = path.join(os.homedir(), ".mcp-tg");
const TOKEN_FILE = path.join(DATA_DIR, "admin.token");
const DAEMON_URL = process.env.MCP_TG_DAEMON_URL || "http://127.0.0.1:17080";
const TIMEOUT_MS = Number(process.env.MCP_TG_APPROVAL_TIMEOUT_MS || 5 * 60 * 1000);

async function main() {
  const raw = await readStdin();
  if (!raw) {
    return;
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }
  const { tool_name, tool_input, session_id, cwd } = input || {};
  if (!tool_name) return;

  const token = readToken();
  if (!token) return;

  let res;
  try {
    res = await fetch(`${DAEMON_URL}/approval/request`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tool_name,
        tool_input: tool_input ?? {},
        session_id,
        cwd,
        timeout_ms: TIMEOUT_MS,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS + 5000),
    });
  } catch (err) {
    logErr(`daemon unreachable: ${err?.message || err}`);
    return;
  }
  if (!res.ok) {
    logErr(`daemon returned ${res.status}`);
    return;
  }
  const body = await res.json().catch(() => null);
  if (!body || !body.decision) return;
  if (body.decision === "passthrough") return; // let native flow handle
  if (body.decision === "timeout") {
    emit({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: body.reason || "approval timeout",
      },
    });
    return;
  }
  emit({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: body.decision === "allow" ? "allow" : "deny",
      permissionDecisionReason: `via ${body.via}`,
    },
  });
}

function readToken() {
  try {
    return fs.readFileSync(TOKEN_FILE, "utf8").trim();
  } catch {
    return null;
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data.trim()));
    process.stdin.on("error", () => resolve(""));
  });
}

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function logErr(msg) {
  process.stderr.write(`mcp-telegram pre-tool-use: ${msg}\n`);
}

main().catch((err) => {
  logErr(`unexpected: ${err?.stack || err}`);
});
