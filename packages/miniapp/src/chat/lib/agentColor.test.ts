import { describe, it, expect } from "vitest";
import { agentColor } from "./agentColor";

describe("agentColor", () => {
  it("is deterministic", () => {
    expect(agentColor("backend-engineer")).toBe(agentColor("backend-engineer"));
  });
  it("main agent gets neutral color", () => {
    expect(agentColor("main")).toBe("#7d8898");
  });
});
