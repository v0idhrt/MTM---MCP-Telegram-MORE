import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { TaskList } from "./TaskList";
import type { ChatTheme } from "../lib/theme";
import type { Task } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const tasks: Task[] = [
  { id: "a", subject: "first", status: "completed" },
  { id: "b", subject: "second", status: "in_progress" },
  { id: "c", subject: "third", status: "pending" },
];

describe("TaskList", () => {
  it("renders each task in order", () => {
    render(<TaskList theme={theme} tasks={tasks} />);
    const rows = screen.getAllByText(/first|second|third/);
    expect(rows.map((r) => r.textContent)).toEqual(["first", "second", "third"]);
  });

  it("empty state shows text + refresh button", () => {
    const fn = vi.fn();
    render(<TaskList theme={theme} tasks={[]} onRefresh={fn} />);
    expect(
      screen.getByText(/Claude не ведёт план в этой сессии/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Обновить/ }));
    expect(fn).toHaveBeenCalled();
  });
});
