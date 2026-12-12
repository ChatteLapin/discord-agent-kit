/** Small utilities bots keep rewriting: rate limits and per-key queues. */

export interface RateLimiterOptions {
  /** At most this many reservations per key in the window. */
  max: number;
  /** Window length in ms. */
  windowMs: number;
  /** Minimum time between two reservations of the same key, in ms. Default 0. */
  minGapMs?: number;
  /** Keys remembered at most (the oldest are forgotten). Default 10000. */
  maxKeys?: number;
  /** Clock, for tests. */
  now?: () => number;
}

export type Reservation = { ok: true } | { ok: false; retryAfterMs: number };

/** A sliding-window rate limiter per key (a user ID, say). */
export function createRateLimiter(opts: RateLimiterOptions): {
  reserve(key: string): Reservation;
  /** Give back the latest reservation (when the work did not happen after all). */
  refund(key: string): void;
  reset(key?: string): void;
} {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10000;
  const hits = new Map<string, number[]>();
  return {
    reserve(key) {
      const t = now();
      const list = (hits.get(key) ?? []).filter(x => t - x < opts.windowMs);
      const last = list[list.length - 1];
      if (opts.minGapMs && last !== undefined && t - last < opts.minGapMs) {
        hits.set(key, list);
        return { ok: false, retryAfterMs: opts.minGapMs - (t - last) };
      }
      if (list.length >= opts.max) {
        hits.set(key, list);
        return { ok: false, retryAfterMs: opts.windowMs - (t - list[0]!) };
      }
      list.push(t);
      hits.delete(key); // keep insertion order = recency
      hits.set(key, list);
      while (hits.size > maxKeys) hits.delete(hits.keys().next().value as string);
      return { ok: true };
    },
    refund(key) {
      hits.get(key)?.pop();
    },
    reset(key) {
      if (key === undefined) hits.clear();
      else hits.delete(key);
    },
  };
}

/** Run tasks one at a time per key (a channel or a user, say); different keys run in parallel. */
export function createKeyedQueue(): { run<T>(key: string, task: () => Promise<T>): Promise<T>; readonly size: number } {
  const tails = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const prev = tails.get(key) ?? Promise.resolve();
      const result = prev.then(task, task);
      const tail = result.catch(() => undefined);
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    get size() {
      return tails.size;
    },
  };
}
