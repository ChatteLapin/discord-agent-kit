/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits, per-key queues and
 * busy keys, error messages, reading secret files, and writing and reading small state files.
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

async function writeAtomicNow(path: string, data: string | Uint8Array, opts: WriteAtomicOptions): Promise<void> {
  const mode = opts.mode ?? 0o600;
  const fsync = opts.fsync ?? true;
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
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
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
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
  const movedTo = quarantineTarget(path, opts);
  if (movedTo) await rename(path, movedTo);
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
  const movedTo = quarantineTarget(path, opts);
  if (movedTo) renameSync(path, movedTo);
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
