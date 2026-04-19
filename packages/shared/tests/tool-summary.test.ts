import { expect, test } from "bun:test";
import { summarizeToolInput } from "../src/tool-summary";

test("Bash summarizes to first 120 chars of command", () => {
  expect(summarizeToolInput("Bash", { command: "pytest tests/" })).toBe("pytest tests/");
  const long = "a".repeat(200);
  const s = summarizeToolInput("Bash", { command: long });
  expect(s?.length).toBe(120);
});

test("Edit/Write/MultiEdit use basename of file_path", () => {
  expect(summarizeToolInput("Edit", { file_path: "/a/b/c.ts" })).toBe("c.ts");
  expect(summarizeToolInput("Write", { file_path: "x/y.md" })).toBe("y.md");
  expect(summarizeToolInput("MultiEdit", { file_path: "foo.py" })).toBe("foo.py");
});

test("Read uses basename", () => {
  expect(summarizeToolInput("Read", { file_path: "/home/user/file.ts" })).toBe("file.ts");
});

test("Task combines subagent_type and description", () => {
  const s = summarizeToolInput("Task", {
    subagent_type: "debugger",
    description: "find the bug",
  });
  expect(s).toBe("debugger: find the bug");
});

test("mcp__* includes tool_name and truncated JSON", () => {
  const s = summarizeToolInput("mcp__telegram__reply", { chat_id: "1", text: "hi" });
  expect(s).toContain("mcp__telegram__reply");
  expect(s?.length).toBeLessThanOrEqual(120);
});

test("unknown tool stringifies JSON truncated to 120", () => {
  const s = summarizeToolInput("Weird", { key: "value" });
  expect(s).toBe('{"key":"value"}');
});

test("null/undefined input returns null", () => {
  expect(summarizeToolInput("Edit", null)).toBeNull();
  expect(summarizeToolInput("Edit", undefined)).toBeNull();
});
