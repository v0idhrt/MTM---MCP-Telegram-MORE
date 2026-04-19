import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskRow } from "./TaskRow";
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

function row(over: Partial<Task>): Task {
  return { id: "x", subject: "label", status: "pending", ...over };
}

describe("TaskRow", () => {
  it("renders pending glyph and normal text colour", () => {
    render(<TaskRow theme={theme} task={row({ status: "pending" })} />);
    expect(screen.getByText("○")).toBeInTheDocument();
    expect(screen.getByText("label")).toBeInTheDocument();
  });

  it("renders in_progress glyph and accent fontWeight", () => {
    render(<TaskRow theme={theme} task={row({ status: "in_progress" })} />);
    expect(screen.getByText("●")).toBeInTheDocument();
    const label = screen.getByText("label");
    expect(label.getAttribute("style")).toMatch(/font-weight:\s*600/);
  });

  it("renders completed glyph with strike-through", () => {
    render(<TaskRow theme={theme} task={row({ status: "completed" })} />);
    expect(screen.getByText("✓")).toBeInTheDocument();
    const label = screen.getByText("label");
    expect(label.getAttribute("style")).toMatch(/line-through/);
  });
});
