import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusDashboard } from "./StatusDashboard";
import type { ChatTheme } from "../lib/theme";
import type { StatusSummary } from "@mcp-tg/shared";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

const full: StatusSummary = {
  approvals_pending: 2,
  mcp_online: true,
  mcp_last_seen: Date.now() - 5_000,
  tunnel_provider: "tuna",
  tunnel_url: "https://abc-host.tuna.am",
  tunnel_started_at: Date.now() - 120_000,
  last_event_at: Date.now() - 2_000,
  tools_24h: 17,
};

describe("StatusDashboard", () => {
  it("renders all five cards with values", () => {
    render(<StatusDashboard theme={theme} summary={full} onApprovalsClick={() => {}} />);
    expect(screen.getByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("MCP")).toBeInTheDocument();
    expect(screen.getByText("online")).toBeInTheDocument();
    expect(screen.getByText("Tunnel")).toBeInTheDocument();
    expect(screen.getByText("tuna")).toBeInTheDocument();
    expect(screen.getByText("Last activity")).toBeInTheDocument();
    expect(screen.getByText("Tools 24h")).toBeInTheDocument();
    expect(screen.getByText("17")).toBeInTheDocument();
  });

  it("shows placeholders when summary is null", () => {
    render(<StatusDashboard theme={theme} summary={null} onApprovalsClick={() => {}} />);
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(5);
  });

  it("calls onApprovalsClick when approvals card clicked", () => {
    const fn = vi.fn();
    render(<StatusDashboard theme={theme} summary={full} onApprovalsClick={fn} />);
    fireEvent.click(screen.getByText("2").closest("button")!);
    expect(fn).toHaveBeenCalled();
  });
});
