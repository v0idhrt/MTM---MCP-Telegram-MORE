const IMPORTANT_TOOLS: ReadonlySet<string> = new Set([
  "Bash",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Task",
]);

export function isImportantTool(name: string): boolean {
  if (IMPORTANT_TOOLS.has(name)) return true;
  if (name.startsWith("mcp__")) return true;
  return false;
}
