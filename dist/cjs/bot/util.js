"use strict";
/** Small utilities bots keep rewriting: rate limits, per-key queues and reading secret files. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SecretFileError = void 0;
exports.createRateLimiter = createRateLimiter;
exports.createKeyedQueue = createKeyedQueue;
exports.readSecretFile = readSecretFile;
const node_fs_1 = require("node:fs");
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
/** Why a secret file was not read. The message names the path, never the contents. */
class SecretFileError extends Error {
    code;
    path;
    constructor(code, path, message) {
        super(message);
        this.name = 'SecretFileError';
        this.code = code;
        this.path = path;
    }
}
exports.SecretFileError = SecretFileError;
/**
 * Read a token or key from a file: refuse it when group or others can access it (looser than 600),
 * strip surrounding whitespace, refuse an empty file. Throws SecretFileError; the error never contains
 * the secret.
 */
function readSecretFile(path, opts = {}) {
    let mode;
    try {
        mode = (0, node_fs_1.statSync)(path).mode;
    }
    catch (err) {
        const code = err.code;
        if (code === 'ENOENT')
            throw new SecretFileError('NOT_FOUND', path, `secret file not found: ${path}`);
        throw new SecretFileError('UNREADABLE', path, `cannot read the secret file: ${path}`);
    }
    if (!opts.allowLoosePermissions && process.platform !== 'win32' && (mode & 0o077) !== 0) {
        throw new SecretFileError('LOOSE_PERMISSIONS', path, `secret file permissions are looser than 600 (${(mode & 0o777).toString(8)}): ${path} (fix with chmod 600)`);
    }
    let text;
    try {
        text = (0, node_fs_1.readFileSync)(path, 'utf8');
    }
    catch {
        throw new SecretFileError('UNREADABLE', path, `cannot read the secret file: ${path}`);
    }
    const secret = text.trim();
    if (!secret)
        throw new SecretFileError('EMPTY', path, `secret file is empty: ${path}`);
    return secret;
}
