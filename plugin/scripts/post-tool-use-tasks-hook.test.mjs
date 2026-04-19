import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, "post-tool-use-tasks-hook.mjs");

function runScript({ port, env = {}, payload }) {
  return new Promise((resolveP) => {
    const child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        MCP_TG_DAEMON_PORT: String(port),
        MCP_TG_HOOK_TOKEN: "hook-sec",
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString()));
    child.stderr.on("data", (c) => (stderr += c.toString()));
    child.on("close", (status) => {
      resolveP({ status, stdout, stderr });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function withMockDaemon(handler) {
  return new Promise((resolveP, rejectP) => {
    const seen = [];
    const srv = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        seen.push({ url: req.url, headers: req.headers, body: data });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.listen(0, "127.0.0.1", async () => {
      const port = srv.address().port;
      try {
        const result = await handler(port);
        srv.close(() => resolveP({ seen, result }));
      } catch (e) {
        srv.close(() => rejectP(e));
      }
    });
  });
}

test("hook posts TodoWrite tasks to the daemon", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      payload: {
        tool_name: "TodoWrite",
        cwd: "/tmp/fixture-project",
        tool_input: {
          todos: [
            { id: "1", content: "do a", status: "pending" },
            { id: "2", content: "do b", status: "in_progress" },
          ],
        },
      },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/hook/tasks");
  assert.equal(seen[0].headers["x-mcp-tg-hook-token"], "hook-sec");
  const body = JSON.parse(seen[0].body);
  assert.ok(body.workspace_slug.startsWith("fixture-project-"));
  assert.equal(body.tasks.length, 2);
  assert.equal(body.tasks[0].subject, "do a");
  assert.equal(body.tasks[0].status, "pending");
});

test("hook is a no-op for non-TodoWrite tools", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      payload: { tool_name: "Bash", cwd: "/x", tool_input: { command: "ls" } },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 0);
});

test("hook is a no-op when MCP_TG_HOOK_TOKEN is unset", async () => {
  const { seen, result } = await withMockDaemon((port) =>
    runScript({
      port,
      env: { MCP_TG_HOOK_TOKEN: "" },
      payload: {
        tool_name: "TodoWrite",
        cwd: "/x",
        tool_input: { todos: [] },
      },
    }),
  );
  assert.equal(result.status, 0);
  assert.equal(seen.length, 0);
});
