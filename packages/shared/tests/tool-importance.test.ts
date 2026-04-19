import { expect, test } from "bun:test";
import { isImportantTool } from "../src/tool-importance";

test("write-action tools are important", () => {
  expect(isImportantTool("Bash")).toBe(true);
  expect(isImportantTool("Edit")).toBe(true);
  expect(isImportantTool("Write")).toBe(true);
  expect(isImportantTool("MultiEdit")).toBe(true);
  expect(isImportantTool("NotebookEdit")).toBe(true);
  expect(isImportantTool("Task")).toBe(true);
});

test("read-only tools are not important", () => {
  expect(isImportantTool("Read")).toBe(false);
  expect(isImportantTool("Grep")).toBe(false);
  expect(isImportantTool("Glob")).toBe(false);
  expect(isImportantTool("LS")).toBe(false);
});

test("mcp__* prefix is always important", () => {
  expect(isImportantTool("mcp__telegram__reply")).toBe(true);
  expect(isImportantTool("mcp__anything")).toBe(true);
});

test("unknown tool defaults to not important", () => {
  expect(isImportantTool("SomeCustomTool")).toBe(false);
});
