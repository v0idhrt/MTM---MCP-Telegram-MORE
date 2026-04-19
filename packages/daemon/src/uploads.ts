import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { basename, extname, join } from "node:path";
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

  registerExistingFile(opts: {
    path: string;
    mime?: string | null;
    name?: string | null;
    origin: "tg" | "miniapp" | "agent";
    workspaceId?: string;
  }): UploadMeta {
    const id = randomUUID();
    const size = statSync(opts.path).size;
    const mime = opts.mime ?? guessMime(opts.path);
    const name = opts.name ?? basename(opts.path);
    this.deps.db.run(
      `INSERT INTO uploads (file_id, path, mime, size, name, origin, workspace_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, opts.path, mime, size, name,
        opts.origin, opts.workspaceId ?? null, Date.now(),
      ],
    );
    return { file_id: id, mime, size, name };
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

function guessMime(path: string): string | null {
  const ext = extname(path).toLowerCase();
  switch (ext) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".gif": return "image/gif";
    case ".webp": return "image/webp";
    case ".mp4": return "video/mp4";
    case ".pdf": return "application/pdf";
    case ".txt": return "text/plain";
    case ".json": return "application/json";
    default: return null;
  }
}
