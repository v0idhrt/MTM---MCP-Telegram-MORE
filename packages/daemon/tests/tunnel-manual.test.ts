import { expect, test } from "bun:test";
import { ManualTunnel } from "../src/tunnel/manual";
import { NoneTunnel } from "../src/tunnel/none";

test("manual returns configured url", async () => {
  const t = new ManualTunnel("https://example.com");
  await t.start(12345);
  expect(await t.getPublicUrl()).toBe("https://example.com");
  await t.stop();
});

test("none throws on getPublicUrl", async () => {
  const t = new NoneTunnel();
  await t.start(12345);
  await expect(t.getPublicUrl()).rejects.toThrow();
});
