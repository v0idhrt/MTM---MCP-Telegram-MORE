import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";
import { TaskRow } from "./TaskRow";

export function TaskList({
  theme,
  tasks,
  onRefresh,
}: {
  theme: ChatTheme;
  tasks: Task[];
  onRefresh?: () => void;
}): JSX.Element {
  if (tasks.length === 0) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: "40px 20px",
          textAlign: "center",
          color: theme.textMuted,
          fontSize: 13,
        }}
      >
        <div>Claude не ведёт план в этой сессии.</div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            style={{
              padding: "6px 14px",
              borderRadius: 9999,
              border: `1px solid ${theme.border}`,
              background: "transparent",
              color: theme.text,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Обновить
          </button>
        )}
      </div>
    );
  }
  return (
    <div style={{ flex: 1, overflowY: "auto" }}>
      {tasks.map((t) => (
        <TaskRow key={t.id} theme={theme} task={t} />
      ))}
    </div>
  );
}
