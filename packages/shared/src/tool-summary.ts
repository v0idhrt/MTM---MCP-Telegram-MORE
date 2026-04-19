const MAX_LEN = 120;

function basename(p: string): string {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}

function trunc(s: string, n = MAX_LEN): string {
  return s.length > n ? s.slice(0, n) : s;
}

export function summarizeToolInput(toolName: string, input: unknown): string | null {
  if (input == null || typeof input !== "object") return null;
  const obj = input as Record<string, unknown>;

  if (toolName === "Bash" && typeof obj.command === "string") {
    return trunc(obj.command);
  }
  if (
    (toolName === "Edit" || toolName === "Write" || toolName === "MultiEdit" ||
     toolName === "NotebookEdit" || toolName === "Read") &&
    typeof obj.file_path === "string"
  ) {
    return basename(obj.file_path);
  }
  if (toolName === "Task") {
    const t = typeof obj.subagent_type === "string" ? obj.subagent_type : "agent";
    const d = typeof obj.description === "string" ? obj.description : "";
    return trunc(d ? `${t}: ${d}` : t);
  }
  if (toolName.startsWith("mcp__")) {
    let preview = "";
    try {
      preview = JSON.stringify(obj).slice(0, MAX_LEN - toolName.length - 1);
    } catch {
      preview = "";
    }
    return trunc(preview ? `${toolName} ${preview}` : toolName);
  }
  try {
    return trunc(JSON.stringify(obj));
  } catch {
    return null;
  }
}
