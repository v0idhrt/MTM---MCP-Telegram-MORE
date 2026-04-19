import { describe, it, expect } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusFeedItem } from "./StatusFeedItem";
import type { ChatTheme } from "../lib/theme";
import type { StatusEventRecord } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const toolEvent: StatusEventRecord = {
  id: 1,
  workspace_id: "ws-1",
  agent: "main",
  phase: "done",
  kind: "tool",
  title: "reply",
  detail: "chat=1 text=hi",
  created_at: Date.now(),
};

describe("StatusFeedItem", () => {
  it("shows title and collapsed row by default", () => {
    render(<StatusFeedItem theme={theme} event={toolEvent} />);
    expect(screen.getByText("reply")).toBeInTheDocument();
    expect(screen.queryByText("chat=1 text=hi")).toBeNull();
  });

  it("expands on click to show detail", () => {
    render(<StatusFeedItem theme={theme} event={toolEvent} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("chat=1 text=hi")).toBeInTheDocument();
  });

  it("renders approval icon based on phase", () => {
    const appr: StatusEventRecord = {
      ...toolEvent,
      id: 2,
      kind: "approval",
      phase: "error",
      title: "denied",
      detail: undefined,
    };
    render(<StatusFeedItem theme={theme} event={appr} />);
    expect(screen.getByText("denied")).toBeInTheDocument();
    expect(screen.getByText("✗")).toBeInTheDocument();
  });
});
