/** Small utilities bots keep rewriting: rate limits, per-key queues and reading secret files. */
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
