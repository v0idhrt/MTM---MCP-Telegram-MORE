import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";

function glyph(status: Task["status"]): string {
  if (status === "in_progress") return "●";
  if (status === "completed") return "✓";
  return "○";
}

export function TaskRow({
  theme,
  task,
}: {
  theme: ChatTheme;
  task: Task;
}): JSX.Element {
  const labelColor =
    task.status === "completed" ? theme.textMuted : theme.text;
  const glyphColor =
    task.status === "in_progress" ? theme.accent : theme.textMuted;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 12px",
        borderBottom: `1px solid ${theme.border}`,
      }}
    >
      <span
        style={{
          width: 22,
          textAlign: "center",
          color: glyphColor,
          fontSize: 14,
        }}
      >
        {glyph(task.status)}
      </span>
      <span
        style={{
          flex: 1,
          color: labelColor,
          fontSize: 13,
          fontWeight: task.status === "in_progress" ? 600 : 400,
          textDecoration:
            task.status === "completed" ? "line-through" : "none",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {task.subject}
      </span>
    </div>
  );
}
