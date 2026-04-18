export interface Backoff {
  next(): number;
  reset(): void;
}

export function makeBackoff(opts: { baseMs: number; capMs: number }): Backoff {
  let attempt = 0;
  return {
    next(): number {
      const d = Math.min(opts.baseMs * 2 ** attempt, opts.capMs);
      attempt++;
      return d;
    },
    reset(): void {
      attempt = 0;
    },
  };
}
