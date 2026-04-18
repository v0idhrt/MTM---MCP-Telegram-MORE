import type { AllowlistRepo } from "./db/allowlist";
import type { ConfigRepo } from "./db/config";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN = 6;
const TTL_MS = 10 * 60 * 1000;

interface Pending {
  code: string;
  userId: number;
  username?: string;
  issuedAt: number;
}

export class PairingService {
  private pending = new Map<number, Pending>();
  private byCode = new Map<string, number>();

  constructor(private allow: AllowlistRepo, private cfg: ConfigRepo) {}

  issueCode(input: { userId: number; username?: string }): string {
    this.gc();
    const existing = this.pending.get(input.userId);
    if (existing) return existing.code;
    let code: string;
    do {
      code = Array.from(
        { length: CODE_LEN },
        () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
      ).join("");
    } while (this.byCode.has(code));
    const p: Pending = {
      code,
      userId: input.userId,
      username: input.username,
      issuedAt: Date.now(),
    };
    this.pending.set(input.userId, p);
    this.byCode.set(code, input.userId);
    return code;
  }

  redeem(code: string): { ok: true; userId: number } | { ok: false; error: string } {
    this.gc();
    const userId = this.byCode.get(code);
    if (!userId) return { ok: false, error: "code not found or expired" };
    const p = this.pending.get(userId)!;

    const isFirst = this.allow.isEmpty();
    this.allow.add({
      userId,
      username: p.username,
      role: isFirst ? "owner" : "user",
    });
    if (isFirst) this.cfg.set("policy", "allowlist");

    this.pending.delete(userId);
    this.byCode.delete(code);
    return { ok: true, userId };
  }

  private gc(): void {
    const cutoff = Date.now() - TTL_MS;
    for (const [uid, p] of this.pending) {
      if (p.issuedAt < cutoff) {
        this.byCode.delete(p.code);
        this.pending.delete(uid);
      }
    }
  }
}
