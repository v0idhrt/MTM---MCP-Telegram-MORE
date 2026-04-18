import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "bun:sqlite";

export interface UploadMeta {
  file_id: string;
  mime: string | null;
  size: number;
  name: string | null;
}

export interface UploadsDeps {
  db: Database;
  dir: string;
  maxBytes: number;
}

export interface StoreOpts {
  origin: "tg" | "miniapp" | "agent";
  workspaceId?: string;
}

export class UploadsService {
  constructor(private deps: UploadsDeps) {}

  async store(file: File, opts: StoreOpts): Promise<UploadMeta> {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.byteLength > this.deps.maxBytes) {
      throw new Error(`file too large: ${buf.byteLength} > ${this.deps.maxBytes}`);
    }
    const id = randomUUID();
    const subdir = join(this.deps.dir, id.slice(0, 2));
    await mkdir(subdir, { recursive: true });
    const path = join(subdir, id);
    await writeFile(path, buf);
    this.deps.db.run(
      `INSERT INTO uploads (file_id, path, mime, size, name, origin, workspace_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, path, file.type || null, buf.byteLength, file.name || null,
        opts.origin, opts.workspaceId ?? null, Date.now(),
      ],
    );
    return { file_id: id, mime: file.type || null, size: buf.byteLength, name: file.name || null };
  }

  pathOf(fileId: string): string | null {
    const r = this.deps.db
      .query<{ path: string }, [string]>("SELECT path FROM uploads WHERE file_id = ?")
      .get(fileId);
    return r?.path ?? null;
  }

  meta(fileId: string): UploadMeta | null {
    const r = this.deps.db
      .query<{ file_id: string; mime: string | null; size: number; name: string | null }, [string]>(
        "SELECT file_id, mime, size, name FROM uploads WHERE file_id = ?",
      )
      .get(fileId);
    return r ?? null;
  }
}
