/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits and quotas, per-key queues and
 * busy keys, error messages, reading secret files, writing and reading small state files, and retrying while a
 * connection is refused.
 */
/** `err.message` for an Error, otherwise `String(err)`. */
export declare function errorMessage(err: unknown): string;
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
export type Reservation = {
    ok: true;
} | {
    ok: false;
    retryAfterMs: number; /** Absolute time (ms) when a retry can succeed. */
    retryAt: number;
};
/** A sliding-window rate limiter per key (a user ID, say). */
export declare function createRateLimiter(opts: RateLimiterOptions): {
    /** Take one slot for `key`. `at` overrides the clock for this call (tests, replay). */
    reserve(key: string, at?: number): Reservation;
    /** Give back the latest reservation (when the work did not happen after all). */
    refund(key: string): void;
    reset(key?: string): void;
};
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
export type QuotaReservation = {
    ok: true;
    period: string; /** Units this key can still take (the smaller of its own and the shared). */
    remaining: number;
    resetsAt?: number;
} | {
    ok: false; /** Which limit refused: the key's own or the shared total. */
    reason: 'key' | 'total';
    period: string;
    remaining: number;
    resetsAt?: number;
};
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
    reserve(key: string, opts?: {
        cost?: number;
    }): QuotaReservation;
    /**
     * Give back `n` units that `key` reserved, to its count and to the total. Never goes below zero, and only
     * what the key still holds comes back. `period` is the one from the reservation (required, so work that
     * ends after midnight cannot give back units of the new period): a refund for an ended period does nothing.
     */
    refund(key: string, n: number, opts: {
        period: string;
    }): void;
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
export declare function createQuota(opts: QuotaOptions): Quota;
/** Run tasks one at a time per key (a channel or a user, say); different keys run in parallel. */
export declare function createKeyedQueue(): {
    run<T>(key: string, task: () => Promise<T>): Promise<T>;
    readonly size: number;
};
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
    run<T>(key: string, task: () => Promise<T>): Promise<{
        ran: true;
        value: T;
    } | {
        ran: false;
    }>;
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
export declare function createBusyKeys(opts?: BusyKeysOptions): BusyKeys;
export type SecretFileErrorCode = 'NOT_FOUND' | 'LOOSE_PERMISSIONS' | 'UNREADABLE' | 'EMPTY';
/** Why a secret file was not read. The message names the path, never the contents. */
export declare class SecretFileError extends Error {
    readonly code: SecretFileErrorCode;
    readonly path: string;
    constructor(code: SecretFileErrorCode, path: string, message: string);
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
export declare function readSecretFile(path: string, opts?: ReadSecretOptions): string;
export interface WriteAtomicOptions {
    /** Permissions of the written file. Default 0o600 (owner only); an existing file gets this mode too. */
    mode?: number;
    /** Permissions of directories created on the way. Default 0o700. Existing directories are left as they are. */
    dirMode?: number;
    /** Flush the file (and, where supported, the directory) to disk before returning. Default true. */
    fsync?: boolean;
}
/**
 * Replace a file all at once: write a temporary file next to it, flush it, then rename it over the target.
 * Readers see either the old or the new contents, never half a file. The temporary file is removed on failure.
 * If `path` is a symbolic link, the link itself is replaced by a regular file (the link target is not written).
 *
 * Writes to the same path from this process run one after another in call order, so the last call always wins
 * (a later, smaller write cannot be overtaken by an earlier one). A failed write does not stop the next one.
 * Do not mix with writeFileAtomicSync for the same path: a sync write cannot wait for a pending async one.
 */
export declare function writeFileAtomic(path: string, data: string | Uint8Array, opts?: WriteAtomicOptions): Promise<void>;
/**
 * writeFileAtomic without a Promise: the whole write happens before it returns, so nothing else in the process
 * can run in between (useful right before exiting, or when another part of the code appends to the same file).
 * Same options and guarantees; throws on failure after removing the temporary file.
 */
export declare function writeFileAtomicSync(path: string, data: string | Uint8Array, opts?: WriteAtomicOptions): void;
/** A JSON file that could not be parsed or did not pass validation. */
export declare class JsonFileError extends Error {
    readonly code: "CORRUPT";
    readonly path: string;
    constructor(path: string, message: string, options?: {
        cause?: unknown;
    });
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
    onCorruptFile?: (info: {
        path: string;
        movedTo?: string;
        error: JsonFileError;
    }) => void;
}
/**
 * Read a small JSON state file. A missing file gives `empty()`. Other read errors (permissions, say) are thrown
 * as they are; only parse and validation failures follow `onCorrupt`.
 */
export declare function readJsonFile<T>(path: string, opts: ReadJsonOptions<T>): Promise<T>;
/** readJsonFile without a Promise, with the same options and behaviour. */
export declare function readJsonFileSync<T>(path: string, opts: ReadJsonOptions<T>): T;
/**
 * True when `err` says the connection was refused (`ECONNREFUSED`): nothing was listening, so the request never
 * reached the server. Looks at `err.code`, then through `cause` and `AggregateError.errors` (fetch wraps the
 * socket error in `cause`; a host with several addresses gives an AggregateError).
 */
export declare function isConnectionRefused(err: unknown): boolean;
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
    onRetry?: (info: {
        attempt: number;
        waitMs: number;
        error: unknown;
    }) => void;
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
export declare function retryWhileRefused<T>(fn: (attempt: number) => Promise<T>, opts?: RetryWhileRefusedOptions): Promise<T>;
