import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = new URL("./migrations/", import.meta.url).pathname;

export function runMigrations(db: Database): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)"
  );
  const currentVersion = parseInt(
    db
      .query<{ value: string }, []>("SELECT value FROM config WHERE key = 'schema_version'")
      .get()?.value ?? "0",
    10
  );

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const version = parseInt(file.split("_")[0], 10);
    if (version <= currentVersion) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    db.transaction(() => {
      db.exec(sql);
    })();
  }
}
