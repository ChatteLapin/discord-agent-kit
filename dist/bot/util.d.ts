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
export type Reservation = {
    ok: true;
} | {
    ok: false;
    retryAfterMs: number;
};
/** A sliding-window rate limiter per key (a user ID, say). */
export declare function createRateLimiter(opts: RateLimiterOptions): {
    reserve(key: string): Reservation;
    /** Give back the latest reservation (when the work did not happen after all). */
    refund(key: string): void;
    reset(key?: string): void;
};
/** Run tasks one at a time per key (a channel or a user, say); different keys run in parallel. */
export declare function createKeyedQueue(): {
    run<T>(key: string, task: () => Promise<T>): Promise<T>;
    readonly size: number;
};
