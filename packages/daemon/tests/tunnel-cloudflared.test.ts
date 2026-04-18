import { expect, test } from "bun:test";
import {
  CloudflaredTunnel,
  type CloudflaredChild,
} from "../src/tunnel/cloudflared";

class FakeChild implements CloudflaredChild {
  private cbs: Array<(line: string) => void> = [];
  onStderr(cb: (l: string) => void): void {
    this.cbs.push(cb);
  }
  emit(l: string): void {
    for (const cb of this.cbs) cb(l);
  }
  async kill(): Promise<void> {}
}

test("parses tunnel URL from stderr lines", async () => {
  const emitter = new FakeChild();
  const t = new CloudflaredTunnel({ spawn: () => ({ process: emitter }) });
  await t.start(17080);
  const urlP = t.getPublicUrl();
  emitter.emit("some log");
  emitter.emit(
    "2026-04-17T00:00Z INF |  https://random-name.trycloudflare.com",
  );
  expect(await urlP).toBe("https://random-name.trycloudflare.com");
  await t.stop();
});

test("onUrlChange fires on subsequent URL lines", async () => {
  const emitter = new FakeChild();
  const t = new CloudflaredTunnel({ spawn: () => ({ process: emitter }) });
  await t.start(17080);
  emitter.emit("https://one.trycloudflare.com");
  const urls: string[] = [];
  t.onUrlChange((u) => urls.push(u));
  emitter.emit("rotated: https://two.trycloudflare.com");
  expect(urls).toEqual(["https://two.trycloudflare.com"]);
});
