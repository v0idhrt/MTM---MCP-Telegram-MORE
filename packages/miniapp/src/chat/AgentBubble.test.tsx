import { expect, test } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { AgentSession, ToolEvent } from "@mcp-tg/shared";
import { AgentBubble } from "./AgentBubble";
import { lightTheme } from "../lib/theme";

const api = {
  getToolEvents: async () => ({
    events: [
      { id: 1, workspace_id: "ws", correlation_id: null, agent: "aaa",
        parent_agent: "main", agent_label: "debugger", tool_name: "Bash",
        args_summary: "pytest", phase: "done", duration_ms: 1200, detail: null,
        is_important: true, created_at: 1 } as ToolEvent,
      { id: 2, workspace_id: "ws", correlation_id: null, agent: "aaa",
        parent_agent: "main", agent_label: "debugger", tool_name: "Read",
        args_summary: "file.ts", phase: "done", duration_ms: 50, detail: null,
        is_important: false, created_at: 2 } as ToolEvent,
    ],
    next_cursor: null,
  }),
} as any;
const live = {
  subscribeTools: () => {}, unsubscribeTools: () => {},
  onMessage: () => () => {},
} as any;

function session(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    id: 1, workspace_id: "ws", session_id: "sess_abcdef12", agent: "aaa",
    parent_agent: "main", agent_label: "debugger",
    started_at: 0, finished_at: 1000, stop_reason: "success", total_tool_calls: 12,
    ...overrides,
  };
}

test("collapsed shows summary with tool count + duration", () => {
  render(<AgentBubble session={session()} api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  expect(screen.getByText(/debugger/)).toBeDefined();
  expect(screen.getByText(/12 tools/)).toBeDefined();
});

test("click expands and shows important tools; unimportant hidden until toggle", async () => {
  render(<AgentBubble session={session()} api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  fireEvent.click(screen.getByTestId("agent-bubble-header"));
  await waitFor(() => expect(screen.getByText(/Bash/)).toBeDefined());
  expect(screen.queryByText(/Read/)).toBeNull();
  fireEvent.click(screen.getByTestId("agent-bubble-toggle-unimportant"));
  await waitFor(() => expect(screen.getByText(/Read/)).toBeDefined());
});

test("active session (finished_at null) auto-expands", async () => {
  render(<AgentBubble session={session({ finished_at: null, stop_reason: null })}
    api={api} live={live} workspaceId="ws" theme={lightTheme} />);
  await waitFor(() => expect(screen.getByText(/Bash/)).toBeDefined());
});
