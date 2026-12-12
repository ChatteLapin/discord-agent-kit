"use strict";
/** Small utilities bots keep rewriting: rate limits and per-key queues. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRateLimiter = createRateLimiter;
exports.createKeyedQueue = createKeyedQueue;
/** A sliding-window rate limiter per key (a user ID, say). */
function createRateLimiter(opts) {
    const now = opts.now ?? Date.now;
    const maxKeys = opts.maxKeys ?? 10000;
    const hits = new Map();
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
                const wait = opts.windowMs - (t - list[0]);
                return { ok: false, retryAfterMs: wait, retryAt: t + wait };
            }
            list.push(t);
            hits.delete(key); // keep insertion order = recency
            hits.set(key, list);
            while (hits.size > maxKeys)
                hits.delete(hits.keys().next().value);
            return { ok: true };
        },
        refund(key) {
            hits.get(key)?.pop();
        },
        reset(key) {
            if (key === undefined)
                hits.clear();
            else
                hits.delete(key);
        },
    };
}
/** Run tasks one at a time per key (a channel or a user, say); different keys run in parallel. */
function createKeyedQueue() {
    const tails = new Map();
    return {
        run(key, task) {
            const prev = tails.get(key) ?? Promise.resolve();
            const result = prev.then(task, task);
            const tail = result.catch(() => undefined);
            tails.set(key, tail);
            void tail.then(() => {
                if (tails.get(key) === tail)
                    tails.delete(key);
            });
            return result;
        },
        get size() {
            return tails.size;
        },
    };
}
