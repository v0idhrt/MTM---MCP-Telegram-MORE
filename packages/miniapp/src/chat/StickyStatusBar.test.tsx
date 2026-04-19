import { expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AgentStateSnapshot } from "@mcp-tg/shared";
import { StickyStatusBar } from "./StickyStatusBar";
import { lightTheme } from "../lib/theme";

test("hidden when active_sessions is empty", () => {
  const snap: AgentStateSnapshot = { workspace_id: "ws", active_sessions: [] };
  const { container } = render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(container.firstChild).toBeNull();
});

test("single agent shows label + current tool", () => {
  const snap: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [{
      agent: "aaa", agent_label: "debugger", parent_agent: "main",
      started_at: 0,
      current_tool: { tool_name: "Bash", args_summary: "pytest", started_at: 0 },
    }],
  };
  render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(screen.getByText(/debugger/)).toBeDefined();
  expect(screen.getByText(/Bash/)).toBeDefined();
});

test("multiple agents shows aggregate count", () => {
  const snap: AgentStateSnapshot = {
    workspace_id: "ws",
    active_sessions: [
      { agent: "a", agent_label: null, parent_agent: null, started_at: 0, current_tool: null },
      { agent: "b", agent_label: "debugger", parent_agent: "main", started_at: 0, current_tool: null },
      { agent: "c", agent_label: "frontend", parent_agent: "main", started_at: 0, current_tool: null },
    ],
  };
  render(<StickyStatusBar snapshot={snap} theme={lightTheme} />);
  expect(screen.getByText(/2 subagents/)).toBeDefined();
});
