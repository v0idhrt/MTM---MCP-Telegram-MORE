import { Database } from "bun:sqlite";

export interface AllowlistEntry {
  tg_user_id: number;
  username: string | null;
  role: "owner" | "user";
  added_at: number;
}

export class AllowlistRepo {
  constructor(private db: Database) {}

  add(input: { userId: number; username?: string; role: "owner" | "user" }): void {
    this.db.run(
      `INSERT INTO allowlist (tg_user_id, username, role, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(tg_user_id) DO UPDATE SET username = excluded.username, role = excluded.role`,
      [input.userId, input.username ?? null, input.role, Date.now()]
    );
  }

  remove(userId: number): void {
    this.db.run("DELETE FROM allowlist WHERE tg_user_id = ?", [userId]);
  }

  has(userId: number): boolean {
    const row = this.db
      .query<{ tg_user_id: number }, [number]>("SELECT tg_user_id FROM allowlist WHERE tg_user_id = ?")
      .get(userId);
    return !!row;
  }

  list(): AllowlistEntry[] {
    return this.db
      .query<AllowlistEntry, []>("SELECT * FROM allowlist ORDER BY added_at ASC")
      .all();
  }

  isEmpty(): boolean {
    return this.list().length === 0;
  }
}
