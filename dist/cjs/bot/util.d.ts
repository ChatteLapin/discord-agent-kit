/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits, per-key queues and
 * busy keys, error messages, reading secret files, and writing and reading small state files.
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
