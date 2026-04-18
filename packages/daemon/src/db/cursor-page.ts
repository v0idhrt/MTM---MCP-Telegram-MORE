import type { Database } from "bun:sqlite";

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export function cursorPage<T extends { id: number }>(
  db: Database,
  table: string,
  workspaceId: string,
  cursor: string | null,
  limit: number,
): Page<T> {
  const cap = Math.max(1, Math.min(limit, 200));
  const where = cursor
    ? "WHERE workspace_id = ? AND id < ?"
    : "WHERE workspace_id = ?";
  const args: (string | number)[] = cursor
    ? [workspaceId, Number(cursor)]
    : [workspaceId];
  const rows = db
    .query<T, never[]>(
      `SELECT * FROM ${table} ${where} ORDER BY id DESC LIMIT ${cap + 1}`,
    )
    .all(...args as never[]);
  const ordered = rows.slice(0, cap).reverse();
  const next = rows.length > cap ? String(rows[cap - 1]!.id) : null;
  return { items: ordered, next_cursor: next };
}
