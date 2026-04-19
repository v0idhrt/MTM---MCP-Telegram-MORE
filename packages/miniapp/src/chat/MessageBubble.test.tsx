import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MessageBubble } from "./MessageBubble";

const theme = {
  bg: "#fff", bg2: "#eee", bg3: "#ddd", text: "#000", textMuted: "#888",
  bubbleUser: "#007aff", bubbleUserText: "#fff", bubbleClaude: "#f1f1f3",
  border: "#ddd", accent: "#007aff", accentText: "#fff",
  link: "#0a66c2", danger: "#e5484d", success: "#22c55e", scheme: "light" as const,
};

describe("MessageBubble", () => {
  it("renders text", () => {
    const r = render(<MessageBubble theme={theme} msg={{
      id: 1, workspace_id: "w1", direction: "outbound",
      text: "hello", agent: "main", ts: Date.now(), source: "agent",
      correlation_id: null, attachments: [],
    }} />);
    expect(r.getByText("hello")).toBeTruthy();
  });
});
