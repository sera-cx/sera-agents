/** Fixed-window per-key limiter. In memory; one process. */
export class RateLimiter {
  private readonly hits = new Map<string, { window: number; n: number }>();
  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const window = Math.floor(this.now() / 60_000);
    const cur = this.hits.get(key);
    if (!cur || cur.window !== window) {
      if (this.hits.size > 10_000) this.hits.clear();
      this.hits.set(key, { window, n: 1 });
      return true;
    }
    cur.n++;
    return cur.n <= this.perMinute;
  }
}
