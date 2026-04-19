import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { StatusCard } from "./StatusCard";
import type { ChatTheme } from "../lib/theme";

const theme = {
  bg: "#000",
  text: "#fff",
  textMuted: "#aaa",
  border: "#333",
  accent: "#4af",
  danger: "#f44",
} as unknown as ChatTheme;

describe("StatusCard", () => {
  it("renders label, value, secondary", () => {
    render(
      <StatusCard theme={theme} label="Approvals" value="3" secondary="ждут" />,
    );
    expect(screen.getByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("ждут")).toBeInTheDocument();
  });

  it("calls onClick when clickable", () => {
    const fn = vi.fn();
    render(
      <StatusCard theme={theme} label="Tunnel" value="tuna" onClick={fn} />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(fn).toHaveBeenCalled();
  });
});
