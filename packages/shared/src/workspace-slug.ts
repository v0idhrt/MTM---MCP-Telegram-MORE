import { createHash } from "node:crypto";

export function computeWorkspaceSlug(cwd: string): string {
  const base = cwd
    .split("/")
    .filter(Boolean)
    .pop()!
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}
