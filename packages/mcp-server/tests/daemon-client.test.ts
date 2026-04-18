import { expect, test } from "bun:test";
import { makeBackoff } from "../src/util/backoff";

test("backoff grows exponentially and caps", () => {
  const b = makeBackoff({ baseMs: 100, capMs: 1000 });
  const seq = Array.from({ length: 6 }, () => b.next());
  expect(seq[0]).toBe(100);
  expect(seq[1]).toBe(200);
  expect(seq[2]).toBe(400);
  expect(seq[3]).toBe(800);
  expect(seq[4]).toBe(1000);
  expect(seq[5]).toBe(1000);
  b.reset();
  expect(b.next()).toBe(100);
});
