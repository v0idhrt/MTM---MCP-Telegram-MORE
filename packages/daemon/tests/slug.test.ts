import { expect, test } from "bun:test";
import { computeSlug } from "../src/workspaces/slug";

test("computeSlug kebab-cases basename and suffixes 6 hex", () => {
  const s = computeSlug("/home/u/projects/Frontend App");
  expect(s).toMatch(/^frontend-app-[0-9a-f]{6}$/);
});

test("computeSlug is stable for the same path", () => {
  const a = computeSlug("/tmp/x");
  const b = computeSlug("/tmp/x");
  expect(a).toBe(b);
});

test("computeSlug differs for different paths with same basename", () => {
  const a = computeSlug("/a/foo");
  const b = computeSlug("/b/foo");
  expect(a).not.toBe(b);
  expect(a.startsWith("foo-")).toBe(true);
  expect(b.startsWith("foo-")).toBe(true);
});
