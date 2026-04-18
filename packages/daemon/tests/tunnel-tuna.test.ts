import { expect, test } from "bun:test";
import { TunaTunnel, type TunaChild } from "../src/tunnel/tuna";

class FakeChild implements TunaChild {
  private cbs: Array<(line: string) => void> = [];
  onStderr(cb: (l: string) => void): void {
    this.cbs.push(cb);
  }
  emit(l: string): void {
    for (const cb of this.cbs) cb(l);
  }
  async kill(): Promise<void> {}
}

test("parses tuna.am URL from output lines", async () => {
  const emitter = new FakeChild();
  const t = new TunaTunnel({ spawn: () => ({ process: emitter }) });
  await t.start(17080);
  const urlP = t.getPublicUrl();
  emitter.emit("INFO[20:59:26] Welcome to Tuna");
  emitter.emit(
    "INFO[20:59:30] Forwarding https://pbfdgo-95-25-167-177.ru.tuna.am -> 127.0.0.1:17080",
  );
  expect(await urlP).toBe("https://pbfdgo-95-25-167-177.ru.tuna.am");
  await t.stop();
});

test("onUrlChange fires on subsequent URL lines", async () => {
  const emitter = new FakeChild();
  const t = new TunaTunnel({ spawn: () => ({ process: emitter }) });
  await t.start(17080);
  emitter.emit("Forwarding https://one.tuna.am -> localhost:17080");
  const urls: string[] = [];
  t.onUrlChange((u) => urls.push(u));
  emitter.emit("Rotated: https://two.tuna.am");
  expect(urls).toEqual(["https://two.tuna.am"]);
});
