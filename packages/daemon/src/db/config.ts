import { Database } from "bun:sqlite";

export class ConfigRepo {
  constructor(private db: Database) {}

  get(key: string): string | null {
    const row = this.db
      .query<{ value: string }, [string]>("SELECT value FROM config WHERE key = ?")
      .get(key);
    return row?.value ?? null;
  }

  set(key: string, value: string): void {
    this.db.run(
      `INSERT INTO config (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value]
    );
  }

  delete(key: string): void {
    this.db.run("DELETE FROM config WHERE key = ?", [key]);
  }
}
