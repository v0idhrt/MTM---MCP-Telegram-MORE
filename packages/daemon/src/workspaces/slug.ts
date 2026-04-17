import { createHash } from "node:crypto";
import { basename } from "node:path";

export function computeSlug(projectPath: string): string {
  const base = basename(projectPath).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(projectPath).digest("hex").slice(0, 6);
  return `${base || "workspace"}-${hash}`;
}
