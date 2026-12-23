/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits and quotas, per-key queues and
 * busy keys, error messages, reading secret files, writing and reading small state files, and retrying while a
 * connection is refused.
 */

import { randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

/** `err.message` for an Error, otherwise `String(err)`. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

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
      // Kept as long as either rule needs them: the gap may be longer than the window.
      const list = (hits.get(key) ?? []).filter(x => t - x < Math.max(opts.windowMs, opts.minGapMs ?? 0));
      const inWindow = list.filter(x => t - x < opts.windowMs);
      const last = list[list.length - 1];
      const gapWait = last === undefined ? 0 : Math.max((opts.minGapMs ?? 0) - (t - last), 0);
      const windowWait = inWindow.length >= opts.max ? opts.windowMs - (t - (inWindow[0] ?? t)) : 0;
      // Both may refuse: say when both are free.
      const wait = Math.max(gapWait, windowWait);
      if (wait > 0) {
        hits.set(key, list);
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

export interface QuotaOptions {
  /** Units each key may use in one period. */
  max: number;
  /** Units all keys together may use in one period. Default: no shared cap. */
  totalMax?: number;
  /**
   * The period a time falls in, as a string (a day like "2026-12-13", say, cut wherever your day starts).
   * When the value changes, a new period starts with nothing used.
   */
  periodOf: (now: number) => string;
  /** When the period containing `now` ends, in ms. Optional; it only fills in `resetsAt`. */
  periodEndsAt?: (now: number) => number;
  /**
   * Keys remembered at most, 1 or more (the least recently reserved are forgotten, and could reserve again).
   * Forgetting a key never lowers the shared total. Default 10000.
   */
  maxKeys?: number;
  /** Clock, for tests. */
  now?: () => number;
}

export type QuotaReservation =
  | { ok: true; period: string; /** Units this key can still take (the smaller of its own and the shared). */ remaining: number; resetsAt?: number }
  | { ok: false; /** Which limit refused: the key's own or the shared total. */ reason: 'key' | 'total'; period: string; remaining: number; resetsAt?: number };

/** What `snapshot()` returns and `restore()` takes: plain JSON, only the current period. */
export interface QuotaState {
  v: 1;
  period: string;
  total: number;
  keys: Record<string, number>;
}

export interface Quota {
  /**
   * Take `cost` units (default 1) for `key` if both its own limit and the shared total allow it. A refused
   * reservation takes nothing. Synchronous, so two callers cannot both take the last unit.
   */
  reserve(key: string, opts?: { cost?: number }): QuotaReservation;
  /**
   * Give back `n` units that `key` reserved, to its count and to the total. Never goes below zero, and only
   * what the key still holds comes back. `period` is the one from the reservation (required, so work that
   * ends after midnight cannot give back units of the new period): a refund for an ended period does nothing.
   */
  refund(key: string, n: number, opts: { period: string }): void;
  /** Units `key` can still take in the current period. */
  remaining(key: string): number;
  /** The current period's use, to save (with writeFileAtomic, say). */
  snapshot(): QuotaState;
  /**
   * Load a saved state. For the current period it is merged with what was used since start (the larger
   * count wins, per key and for the total), so calling it late never lowers the counts. A state from any
   * other period is ignored (periods are only compared for equality: a clock set back also ignores it).
   * A malformed state throws a TypeError and changes nothing; the caller decides whether to start empty or stop.
   * Keys come back in the saved order, except that JSON objects put integer-like keys ("42") first.
   */
  restore(state: unknown): void;
  /** Forget one key's use (the shared total stays as it is), or everything. */
  reset(key?: string): void;
}

/**
 * Fixed-period quotas per key, with an optional shared total: "6 a day per user, 60 a day in all", where the
 * day is a fixed period, not a sliding window (use createRateLimiter for that). The state can be saved and
 * restored, so a restart does not reset the counts.
 *
 * ```ts
 * const quota = createQuota({ max: 6, totalMax: 60, periodOf: t => businessDay(t) });
 * quota.restore(await readJsonFile(file, { empty: () => quota.snapshot() }));
 * const r = quota.reserve(userId, { cost: images.length });
 * if (!r.ok) return refuse(r.reason, r.remaining);
 * try {
 *   await writeFileAtomic(file, JSON.stringify(quota.snapshot()));
 * } catch {
 *   quota.refund(userId, images.length, { period: r.period });
 *   return refuse('unavailable');   // do not let an uncounted call through
 * }
 * ```
 */
export function createQuota(opts: QuotaOptions): Quota {
  const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  if (!isCount(opts.max)) throw new RangeError('createQuota: max must be a non-negative integer');
  if (opts.totalMax !== undefined && !isCount(opts.totalMax)) throw new RangeError('createQuota: totalMax must be a non-negative integer');
  if (opts.maxKeys !== undefined && (!isCount(opts.maxKeys) || opts.maxKeys < 1)) throw new RangeError('createQuota: maxKeys must be a positive integer');
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10000;
  const totalMax = opts.totalMax ?? Infinity;
  let period: string | undefined;
  let total = 0;
  const used = new Map<string, number>(); // insertion order = recency of reservation

  // Move to the current period, clearing the counts when it changed.
  const current = (): { period: string; t: number } => {
    const t = now();
    const p = opts.periodOf(t);
    if (p !== period) {
      period = p;
      total = 0;
      used.clear();
    }
    return { period: p, t };
  };
  const left = (key: string): number => Math.max(0, Math.min(opts.max - (used.get(key) ?? 0), totalMax - total));
  const forgetOldest = (): void => {
    while (used.size > maxKeys) used.delete(used.keys().next().value as string);
  };

  return {
    reserve(key, { cost = 1 } = {}) {
      if (!Number.isInteger(cost) || cost < 1) throw new RangeError('quota.reserve: cost must be a positive integer');
      const { period: p, t } = current();
      const resetsAt = opts.periodEndsAt?.(t);
      const base = resetsAt === undefined ? { period: p } : { period: p, resetsAt };
      const mine = used.get(key) ?? 0;
      if (mine + cost > opts.max) return { ok: false, reason: 'key', ...base, remaining: left(key) };
      if (total + cost > totalMax) return { ok: false, reason: 'total', ...base, remaining: left(key) };
      used.delete(key);
      used.set(key, mine + cost);
      total += cost;
      forgetOldest();
      return { ok: true, ...base, remaining: left(key) };
    },
    refund(key, n, { period: of }) {
      if (!Number.isInteger(n) || n < 0) throw new RangeError('quota.refund: n must be a non-negative integer');
      const { period: p } = current();
      if (of !== p) return;
      const mine = used.get(key) ?? 0;
      // Only what the key still holds comes back, so a refund for a forgotten key never frees shared units.
      const back = Math.min(n, mine);
      if (mine - back === 0) used.delete(key);
      else used.set(key, mine - back);
      total = Math.max(0, total - back);
    },
    remaining(key) {
      current();
      return left(key);
    },
    snapshot() {
      const { period: p } = current();
      return { v: 1, period: p, total, keys: Object.fromEntries(used) };
    },
    restore(state) {
      const s = state as Partial<QuotaState> | null;
      if (typeof s !== 'object' || s === null || Array.isArray(s)) throw new TypeError('quota.restore: state is not an object');
      if (s.v !== 1) throw new TypeError('quota.restore: unknown state version');
      if (typeof s.period !== 'string') throw new TypeError('quota.restore: period is not a string');
      if (!isCount(s.total)) throw new TypeError('quota.restore: total is not a non-negative integer');
      if (typeof s.keys !== 'object' || s.keys === null || Array.isArray(s.keys)) throw new TypeError('quota.restore: keys is not an object');
      const entries = Object.entries(s.keys as Record<string, unknown>);
      for (const [, n] of entries) if (!isCount(n)) throw new TypeError('quota.restore: a key count is not a non-negative integer');
      const { period: p } = current();
      if (s.period !== p) return; // saved in another period: nothing carries over
      let sum = 0;
      const merged = new Map<string, number>();
      for (const [key, n] of entries as [string, number][]) {
        sum += n;
        const m = Math.max(n, used.get(key) ?? 0);
        if (m > 0) merged.set(key, m);
      }
      for (const [key, n] of used) if (!merged.has(key)) merged.set(key, n); // reserved since start: most recent
      used.clear();
      for (const [key, n] of merged) used.set(key, n);
      total = Math.max(total, s.total, sum); // a total below the keys' sum is read on the safe side
      forgetOldest();
    },
    reset(key) {
      if (key === undefined) {
        used.clear();
        total = 0;
      } else {
        used.delete(key);
      }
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

export interface BusyKeysOptions {
  /**
   * Treat a key as free again after it has been held this long, in ms, so a task that never settles
   * cannot lock its key forever. Default: no limit.
   */
  maxHoldMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}

export interface BusyKeys {
  /** Take `key` if it is free: returns a release function (safe to call twice), or null when busy. */
  tryAcquire(key: string): (() => void) | null;
  /**
   * Run `task` holding `key`, or skip it when the key is busy. The key is released when the task
   * settles, also when it throws (the error is passed on).
   */
  run<T>(key: string, task: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
  /** True while `key` is held. */
  has(key: string): boolean;
  /** Number of keys held. */
  readonly size: number;
}

/**
 * Refuse work while the same key is already being handled (a button pressed twice, say).
 * Unlike createKeyedQueue, the second caller does not wait: it is told the key is busy.
 *
 * ```ts
 * const busy = createBusyKeys();
 * const r = await busy.run(`approve:${id}`, () => approve(id));
 * if (!r.ran) await replySafely(interaction, 'Already in progress.');
 * ```
 */
export function createBusyKeys(opts: BusyKeysOptions = {}): BusyKeys {
  const now = opts.now ?? Date.now;
  const held = new Map<string, { since: number }>();
  const current = (key: string): { since: number } | undefined => {
    const h = held.get(key);
    if (h && opts.maxHoldMs !== undefined && now() - h.since >= opts.maxHoldMs) {
      held.delete(key);
      return undefined;
    }
    return h;
  };
  const tryAcquire = (key: string): (() => void) | null => {
    if (current(key)) return null;
    const token = { since: now() };
    held.set(key, token);
    // Only remove our own hold: after maxHoldMs another caller may hold the key.
    return () => {
      if (held.get(key) === token) held.delete(key);
    };
  };
  return {
    tryAcquire,
    async run<T>(key: string, task: () => Promise<T>) {
      const release = tryAcquire(key);
      if (!release) return { ran: false } as const;
      try {
        return { ran: true, value: await task() } as const;
      } finally {
        release();
      }
    },
    has(key) {
      return current(key) !== undefined;
    },
    get size() {
      for (const key of [...held.keys()]) current(key);
      return held.size;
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

export interface WriteAtomicOptions {
  /** Permissions of the written file. Default 0o600 (owner only); an existing file gets this mode too. */
  mode?: number;
  /** Permissions of directories created on the way. Default 0o700. Existing directories are left as they are. */
  dirMode?: number;
  /** Flush the file (and, where supported, the directory) to disk before returning. Default true. */
  fsync?: boolean;
}

// Pending async writes per resolved path, so that writes to one file finish in the order they were started.
const writeTails = new Map<string, Promise<unknown>>();

/**
 * Replace a file all at once: write a temporary file next to it, flush it, then rename it over the target.
 * Readers see either the old or the new contents, never half a file. The temporary file is removed on failure.
 * If `path` is a symbolic link, the link itself is replaced by a regular file (the link target is not written).
 *
 * Writes to the same path from this process run one after another in call order, so the last call always wins
 * (a later, smaller write cannot be overtaken by an earlier one). A failed write does not stop the next one.
 * Do not mix with writeFileAtomicSync for the same path: a sync write cannot wait for a pending async one.
 */
export function writeFileAtomic(path: string, data: string | Uint8Array, opts: WriteAtomicOptions = {}): Promise<void> {
  const key = resolve(path);
  const prev = writeTails.get(key) ?? Promise.resolve();
  const run = () => writeAtomicNow(path, data, opts);
  const result = prev.then(run, run);
  const tail = result.catch(() => undefined);
  writeTails.set(key, tail);
  void tail.then(() => {
    if (writeTails.get(key) === tail) writeTails.delete(key);
  });
  return result;
}

/** A temporary name beside the target. The target's name is cut (to 50 characters), so a long one still fits. */
function tempName(path: string): string {
  return `.${[...basename(path)].slice(0, 50).join('')}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
}

async function writeAtomicNow(path: string, data: string | Uint8Array, opts: WriteAtomicOptions): Promise<void> {
  const mode = opts.mode ?? 0o600;
  const fsync = opts.fsync ?? true;
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
  const tmp = join(dir, tempName(path));
  let fh: FileHandle | undefined;
  try {
    fh = await open(tmp, 'wx', mode);
    await fh.writeFile(data);
    if (fsync) await fh.sync();
    await fh.close();
    fh = undefined;
    // open() applies the umask; set the exact mode asked for.
    if (process.platform !== 'win32') await chmod(tmp, mode);
    await rename(tmp, path);
  } catch (err) {
    await fh?.close().catch(() => undefined);
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  if (fsync && process.platform !== 'win32') {
    // Make the rename itself durable. Not every file system allows this; the data is already written.
    try {
      const d = await open(dir, 'r');
      try {
        await d.sync();
      } finally {
        await d.close();
      }
    } catch {
      // ignore
    }
  }
}

/**
 * writeFileAtomic without a Promise: the whole write happens before it returns, so nothing else in the process
 * can run in between (useful right before exiting, or when another part of the code appends to the same file).
 * Same options and guarantees; throws on failure after removing the temporary file.
 */
export function writeFileAtomicSync(path: string, data: string | Uint8Array, opts: WriteAtomicOptions = {}): void {
  const mode = opts.mode ?? 0o600;
  const fsync = opts.fsync ?? true;
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
  const tmp = join(dir, tempName(path));
  let fd: number | undefined;
  try {
    fd = openSync(tmp, 'wx', mode);
    writeFileSync(fd, data);
    if (fsync) fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    if (process.platform !== 'win32') chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
    rmSync(tmp, { force: true });
    throw err;
  }
  if (fsync && process.platform !== 'win32') {
    try {
      const d = openSync(dir, 'r');
      try {
        fsyncSync(d);
      } finally {
        closeSync(d);
      }
    } catch {
      // ignore
    }
  }
}

/** A JSON file that could not be parsed or did not pass validation. */
export class JsonFileError extends Error {
  readonly code = 'CORRUPT' as const;
  readonly path: string;
  constructor(path: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'JsonFileError';
    this.path = path;
  }
}

export interface ReadJsonOptions<T> {
  /** The value to use when the file does not exist (and, with onCorrupt "empty" or "quarantine", when it is corrupt). */
  empty: () => T;
  /** Check the parsed value; false counts as a corrupt file. Default: anything parsed is accepted. */
  validate?: (value: unknown) => boolean;
  /**
   * What to do with a file that cannot be parsed or fails validation:
   * "throw" a JsonFileError (default), use `empty()` and leave the file ("empty"), or rename the file
   * aside to `<name>.corrupt-<time>-<random>` and use `empty()` ("quarantine", so the next write does not destroy it;
   * if the file cannot be moved, that error is thrown).
   */
  onCorrupt?: 'throw' | 'empty' | 'quarantine';
  /** Called when a corrupt file was replaced by `empty()`, with where it was moved (quarantine only). */
  onCorruptFile?: (info: { path: string; movedTo?: string; error: JsonFileError }) => void;
}

/**
 * Read a small JSON state file. A missing file gives `empty()`. Other read errors (permissions, say) are thrown
 * as they are; only parse and validation failures follow `onCorrupt`.
 */
export async function readJsonFile<T>(path: string, opts: ReadJsonOptions<T>): Promise<T> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return opts.empty();
    throw err;
  }
  const parsed = parseJsonState(path, text, opts);
  if (parsed.ok) return parsed.value;
  if ((opts.onCorrupt ?? 'throw') === 'throw') throw parsed.error;
  let movedTo = quarantineTarget(path, opts);
  if (movedTo) {
    try {
      await rename(path, movedTo);
    } catch (err) {
      if ((err as { code?: string }).code !== 'ENOENT') throw err;
      movedTo = undefined; // another reader moved it first
    }
  }
  return corruptToEmpty(path, movedTo, parsed.error, opts);
}

/** readJsonFile without a Promise, with the same options and behaviour. */
export function readJsonFileSync<T>(path: string, opts: ReadJsonOptions<T>): T {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return opts.empty();
    throw err;
  }
  const parsed = parseJsonState(path, text, opts);
  if (parsed.ok) return parsed.value;
  if ((opts.onCorrupt ?? 'throw') === 'throw') throw parsed.error;
  let movedTo = quarantineTarget(path, opts);
  if (movedTo) {
    try {
      renameSync(path, movedTo);
    } catch (err) {
      if ((err as { code?: string }).code !== 'ENOENT') throw err;
      movedTo = undefined; // another reader moved it first
    }
  }
  return corruptToEmpty(path, movedTo, parsed.error, opts);
}

function parseJsonState<T>(path: string, text: string, opts: ReadJsonOptions<T>): { ok: true; value: T } | { ok: false; error: JsonFileError } {
  try {
    const value: unknown = JSON.parse(text);
    if (!opts.validate || opts.validate(value)) return { ok: true, value: value as T };
    return { ok: false, error: new JsonFileError(path, `JSON file failed validation: ${path}`) };
  } catch (err) {
    return { ok: false, error: new JsonFileError(path, `JSON file cannot be parsed: ${path}`, { cause: err }) };
  }
}

// Where to move a corrupt file for onCorrupt "quarantine"; undefined for "empty".
function quarantineTarget<T>(path: string, opts: ReadJsonOptions<T>): string | undefined {
  return (opts.onCorrupt ?? 'throw') === 'quarantine'
    ? `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`
    : undefined;
}

function corruptToEmpty<T>(path: string, movedTo: string | undefined, error: JsonFileError, opts: ReadJsonOptions<T>): T {
  try {
    opts.onCorruptFile?.({ path, movedTo, error });
  } catch {
    // a failing logger does not change the result
  }
  return opts.empty();
}

/**
 * True when `err` says the connection was refused (`ECONNREFUSED`): nothing was listening, so the request never
 * reached the server. Looks at `err.code`, then through `cause` and `AggregateError.errors` (fetch wraps the
 * socket error in `cause`; a host with several addresses gives an AggregateError).
 */
export function isConnectionRefused(err: unknown): boolean {
  const seen = new Set<unknown>();
  const visit = (e: unknown, depth: number): boolean => {
    if (e === null || typeof e !== 'object' || depth > 4 || seen.has(e)) return false;
    seen.add(e);
    const x = e as { code?: unknown; cause?: unknown; errors?: unknown };
    if (x.code === 'ECONNREFUSED') return true;
    if (Array.isArray(x.errors) && x.errors.some(inner => visit(inner, depth + 1))) return true;
    return visit(x.cause, depth + 1);
  };
  return visit(err, 0);
}

export interface RetryWhileRefusedOptions {
  /** Tries in all, including the first. Default 6 (with the default waits, about 34 seconds). Not a finite number: the default. */
  attempts?: number;
  /** Wait before the second try, in ms; doubles each time. Default 2000. */
  delayMs?: number;
  /** Longest wait between two tries, in ms. Default 10000. */
  maxDelayMs?: number;
  /** Which errors to retry. Default isConnectionRefused. */
  isRetryable?: (err: unknown) => boolean;
  /** Called before each wait. A throwing callback is ignored. */
  onRetry?: (info: { attempt: number; waitMs: number; error: unknown }) => void;
  /** Stop waiting: the call then rejects with the signal's reason. */
  signal?: AbortSignal;
  /** Sleep function, for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Run `fn`, and run it again only while the connection is refused, waiting a little longer each time.
 * For calls to a service that restarts now and then (a local API during a deploy, say): a refused connection
 * means the request never arrived, so trying again is safe even for a POST. Any other error (a timeout, a 5xx,
 * a reset) is passed on at once, because the server may already have acted on the request. After the last try
 * the last error is passed on as is. Keep `fn` to a single request: if it makes several, an earlier one that
 * succeeded is sent again when a later one is refused.
 *
 * ```ts
 * await retryWhileRefused(() => fetch('http://127.0.0.1:3000/events', { method: 'POST', body }), {
 *   onRetry: ({ attempt, waitMs }) => console.warn(`API not up (try ${attempt}), retrying in ${waitMs} ms`),
 * });
 * ```
 */
export async function retryWhileRefused<T>(
  fn: (attempt: number) => Promise<T>,
  opts: RetryWhileRefusedOptions = {},
): Promise<T> {
  const num = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v : d);
  const attempts = Math.max(1, Math.floor(num(opts.attempts, 6)));
  const firstDelay = Math.max(0, num(opts.delayMs, 2000));
  const maxDelay = Math.max(0, num(opts.maxDelayMs, 10000));
  const isRetryable = opts.isRetryable ?? isConnectionRefused;
  const sleep = opts.sleep ?? abortableSleep;
  for (let attempt = 1; ; attempt++) {
    opts.signal?.throwIfAborted();
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= attempts || !isRetryable(err)) throw err;
      const waitMs = Math.min(firstDelay * 2 ** (attempt - 1), maxDelay);
      try {
        opts.onRetry?.({ attempt, waitMs, error: err });
      } catch {
        // a failing logger does not stop the retries
      }
      await sleep(waitMs, opts.signal);
    }
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
