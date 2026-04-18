import { describe, it, expect } from "bun:test";
import { ChatWsEventSchema, type ChatMessage } from "../src/chat";
import * as v from "valibot";

describe("ChatWsEvent runtime validation", () => {
  it("accepts a valid message.appended event", () => {
    const ev = {
      type: "message.appended",
      workspace_id: "w1",
      kind: "message",
      message: {
        id: 1,
        workspace_id: "w1",
        direction: "outbound",
        text: "hi",
        agent: "main",
        ts: 1,
        source: "agent",
        correlation_id: null,
        attachments: [],
      } satisfies ChatMessage,
    };
    expect(() => v.parse(ChatWsEventSchema, ev)).not.toThrow();
  });

  it("rejects unknown discriminator", () => {
    expect(() =>
      v.parse(ChatWsEventSchema, { type: "wat" }),
    ).toThrow();
  });
});
