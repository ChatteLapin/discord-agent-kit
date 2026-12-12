/** Small utilities bots keep rewriting: rate limits, per-key queues and reading secret files. */

import { readFileSync, statSync } from 'node:fs';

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

export type Reservation = { ok: true } | { ok: false; retryAfterMs: number; /** Absolute time (ms) when a retry can succeed. */ retryAt: number };

/** A sliding-window rate limiter per key (a user ID, say). */
export function createRateLimiter(opts: RateLimiterOptions): {
  /** Take one slot for `key`. `at` overrides the clock for this call (tests, replay). */
  reserve(key: string, at?: number): Reservation;
  /** Give back the latest reservation (when the work did not happen after all). */
  refund(key: string): void;
  reset(key?: string): void;
} {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10000;
  const hits = new Map<string, number[]>();
  return {
    reserve(key, at) {
      const t = at ?? now();
      const list = (hits.get(key) ?? []).filter(x => t - x < opts.windowMs);
      const last = list[list.length - 1];
      if (opts.minGapMs && last !== undefined && t - last < opts.minGapMs) {
        hits.set(key, list);
        const wait = opts.minGapMs - (t - last);
        return { ok: false, retryAfterMs: wait, retryAt: t + wait };
      }
      if (list.length >= opts.max) {
        hits.set(key, list);
        const wait = opts.windowMs - (t - list[0]!);
        return { ok: false, retryAfterMs: wait, retryAt: t + wait };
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

export type SecretFileErrorCode = 'NOT_FOUND' | 'LOOSE_PERMISSIONS' | 'UNREADABLE' | 'EMPTY';

/** Why a secret file was not read. The message names the path, never the contents. */
export class SecretFileError extends Error {
  readonly code: SecretFileErrorCode;
  readonly path: string;
  constructor(code: SecretFileErrorCode, path: string, message: string) {
    super(message);
    this.name = 'SecretFileError';
    this.code = code;
    this.path = path;
  }
}

export interface ReadSecretOptions {
  /** Read even when group or others have any access. Default false. (Not checked on Windows.) */
  allowLoosePermissions?: boolean;
}

/**
 * Read a token or key from a file: refuse it when group or others can access it (looser than 600),
 * strip surrounding whitespace, refuse an empty file. Throws SecretFileError; the error never contains
 * the secret.
 */
export function readSecretFile(path: string, opts: ReadSecretOptions = {}): string {
  let mode: number;
  try {
    mode = statSync(path).mode;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT') throw new SecretFileError('NOT_FOUND', path, `secret file not found: ${path}`);
    throw new SecretFileError('UNREADABLE', path, `cannot read the secret file: ${path}`);
  }
  if (!opts.allowLoosePermissions && process.platform !== 'win32' && (mode & 0o077) !== 0) {
    throw new SecretFileError('LOOSE_PERMISSIONS', path,
      `secret file permissions are looser than 600 (${(mode & 0o777).toString(8)}): ${path} (fix with chmod 600)`);
  }
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new SecretFileError('UNREADABLE', path, `cannot read the secret file: ${path}`);
  }
  const secret = text.trim();
  if (!secret) throw new SecretFileError('EMPTY', path, `secret file is empty: ${path}`);
  return secret;
}
