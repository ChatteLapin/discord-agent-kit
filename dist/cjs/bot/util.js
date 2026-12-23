"use strict";
/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits and quotas, per-key queues and
 * busy keys, error messages, reading secret files, writing and reading small state files, and retrying while a
 * connection is refused.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.JsonFileError = exports.SecretFileError = void 0;
exports.errorMessage = errorMessage;
exports.createRateLimiter = createRateLimiter;
exports.createQuota = createQuota;
exports.createKeyedQueue = createKeyedQueue;
exports.createBusyKeys = createBusyKeys;
exports.readSecretFile = readSecretFile;
exports.writeFileAtomic = writeFileAtomic;
exports.writeFileAtomicSync = writeFileAtomicSync;
exports.readJsonFile = readJsonFile;
exports.readJsonFileSync = readJsonFileSync;
exports.isConnectionRefused = isConnectionRefused;
exports.retryWhileRefused = retryWhileRefused;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
/** `err.message` for an Error, otherwise `String(err)`. */
function errorMessage(err) {
    return err instanceof Error ? err.message : String(err);
}
/** A sliding-window rate limiter per key (a user ID, say). */
function createRateLimiter(opts) {
    const now = opts.now ?? Date.now;
    const maxKeys = opts.maxKeys ?? 10000;
    const hits = new Map();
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
function createQuota(opts) {
    const isCount = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
    if (!isCount(opts.max))
        throw new RangeError('createQuota: max must be a non-negative integer');
    if (opts.totalMax !== undefined && !isCount(opts.totalMax))
        throw new RangeError('createQuota: totalMax must be a non-negative integer');
    if (opts.maxKeys !== undefined && (!isCount(opts.maxKeys) || opts.maxKeys < 1))
        throw new RangeError('createQuota: maxKeys must be a positive integer');
    const now = opts.now ?? Date.now;
    const maxKeys = opts.maxKeys ?? 10000;
    const totalMax = opts.totalMax ?? Infinity;
    let period;
    let total = 0;
    const used = new Map(); // insertion order = recency of reservation
    // Move to the current period, clearing the counts when it changed.
    const current = () => {
        const t = now();
        const p = opts.periodOf(t);
        if (p !== period) {
            period = p;
            total = 0;
            used.clear();
        }
        return { period: p, t };
    };
    const left = (key) => Math.max(0, Math.min(opts.max - (used.get(key) ?? 0), totalMax - total));
    const forgetOldest = () => {
        while (used.size > maxKeys)
            used.delete(used.keys().next().value);
    };
    return {
        reserve(key, { cost = 1 } = {}) {
            if (!Number.isInteger(cost) || cost < 1)
                throw new RangeError('quota.reserve: cost must be a positive integer');
            const { period: p, t } = current();
            const resetsAt = opts.periodEndsAt?.(t);
            const base = resetsAt === undefined ? { period: p } : { period: p, resetsAt };
            const mine = used.get(key) ?? 0;
            if (mine + cost > opts.max)
                return { ok: false, reason: 'key', ...base, remaining: left(key) };
            if (total + cost > totalMax)
                return { ok: false, reason: 'total', ...base, remaining: left(key) };
            used.delete(key);
            used.set(key, mine + cost);
            total += cost;
            forgetOldest();
            return { ok: true, ...base, remaining: left(key) };
        },
        refund(key, n, { period: of }) {
            if (!Number.isInteger(n) || n < 0)
                throw new RangeError('quota.refund: n must be a non-negative integer');
            const { period: p } = current();
            if (of !== p)
                return;
            const mine = used.get(key) ?? 0;
            // Only what the key still holds comes back, so a refund for a forgotten key never frees shared units.
            const back = Math.min(n, mine);
            if (mine - back === 0)
                used.delete(key);
            else
                used.set(key, mine - back);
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
            const s = state;
            if (typeof s !== 'object' || s === null || Array.isArray(s))
                throw new TypeError('quota.restore: state is not an object');
            if (s.v !== 1)
                throw new TypeError('quota.restore: unknown state version');
            if (typeof s.period !== 'string')
                throw new TypeError('quota.restore: period is not a string');
            if (!isCount(s.total))
                throw new TypeError('quota.restore: total is not a non-negative integer');
            if (typeof s.keys !== 'object' || s.keys === null || Array.isArray(s.keys))
                throw new TypeError('quota.restore: keys is not an object');
            const entries = Object.entries(s.keys);
            for (const [, n] of entries)
                if (!isCount(n))
                    throw new TypeError('quota.restore: a key count is not a non-negative integer');
            const { period: p } = current();
            if (s.period !== p)
                return; // saved in another period: nothing carries over
            let sum = 0;
            const merged = new Map();
            for (const [key, n] of entries) {
                sum += n;
                const m = Math.max(n, used.get(key) ?? 0);
                if (m > 0)
                    merged.set(key, m);
            }
            for (const [key, n] of used)
                if (!merged.has(key))
                    merged.set(key, n); // reserved since start: most recent
            used.clear();
            for (const [key, n] of merged)
                used.set(key, n);
            total = Math.max(total, s.total, sum); // a total below the keys' sum is read on the safe side
            forgetOldest();
        },
        reset(key) {
            if (key === undefined) {
                used.clear();
                total = 0;
            }
            else {
                used.delete(key);
            }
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
function createBusyKeys(opts = {}) {
    const now = opts.now ?? Date.now;
    const held = new Map();
    const current = (key) => {
        const h = held.get(key);
        if (h && opts.maxHoldMs !== undefined && now() - h.since >= opts.maxHoldMs) {
            held.delete(key);
            return undefined;
        }
        return h;
    };
    const tryAcquire = (key) => {
        if (current(key))
            return null;
        const token = { since: now() };
        held.set(key, token);
        // Only remove our own hold: after maxHoldMs another caller may hold the key.
        return () => {
            if (held.get(key) === token)
                held.delete(key);
        };
    };
    return {
        tryAcquire,
        async run(key, task) {
            const release = tryAcquire(key);
            if (!release)
                return { ran: false };
            try {
                return { ran: true, value: await task() };
            }
            finally {
                release();
            }
        },
        has(key) {
            return current(key) !== undefined;
        },
        get size() {
            for (const key of [...held.keys()])
                current(key);
            return held.size;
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
// Pending async writes per resolved path, so that writes to one file finish in the order they were started.
const writeTails = new Map();
/**
 * Replace a file all at once: write a temporary file next to it, flush it, then rename it over the target.
 * Readers see either the old or the new contents, never half a file. The temporary file is removed on failure.
 * If `path` is a symbolic link, the link itself is replaced by a regular file (the link target is not written).
 *
 * Writes to the same path from this process run one after another in call order, so the last call always wins
 * (a later, smaller write cannot be overtaken by an earlier one). A failed write does not stop the next one.
 * Do not mix with writeFileAtomicSync for the same path: a sync write cannot wait for a pending async one.
 */
function writeFileAtomic(path, data, opts = {}) {
    const key = (0, node_path_1.resolve)(path);
    const prev = writeTails.get(key) ?? Promise.resolve();
    const run = () => writeAtomicNow(path, data, opts);
    const result = prev.then(run, run);
    const tail = result.catch(() => undefined);
    writeTails.set(key, tail);
    void tail.then(() => {
        if (writeTails.get(key) === tail)
            writeTails.delete(key);
    });
    return result;
}
/** A temporary name beside the target. The target's name is cut (to 50 characters), so a long one still fits. */
function tempName(path) {
    return `.${[...(0, node_path_1.basename)(path)].slice(0, 50).join('')}.${process.pid}.${(0, node_crypto_1.randomBytes)(6).toString('hex')}.tmp`;
}
async function writeAtomicNow(path, data, opts) {
    const mode = opts.mode ?? 0o600;
    const fsync = opts.fsync ?? true;
    const dir = (0, node_path_1.dirname)(path);
    await (0, promises_1.mkdir)(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
    const tmp = (0, node_path_1.join)(dir, tempName(path));
    let fh;
    try {
        fh = await (0, promises_1.open)(tmp, 'wx', mode);
        await fh.writeFile(data);
        if (fsync)
            await fh.sync();
        await fh.close();
        fh = undefined;
        // open() applies the umask; set the exact mode asked for.
        if (process.platform !== 'win32')
            await (0, promises_1.chmod)(tmp, mode);
        await (0, promises_1.rename)(tmp, path);
    }
    catch (err) {
        await fh?.close().catch(() => undefined);
        await (0, promises_1.rm)(tmp, { force: true }).catch(() => undefined);
        throw err;
    }
    if (fsync && process.platform !== 'win32') {
        // Make the rename itself durable. Not every file system allows this; the data is already written.
        try {
            const d = await (0, promises_1.open)(dir, 'r');
            try {
                await d.sync();
            }
            finally {
                await d.close();
            }
        }
        catch {
            // ignore
        }
    }
}
/**
 * writeFileAtomic without a Promise: the whole write happens before it returns, so nothing else in the process
 * can run in between (useful right before exiting, or when another part of the code appends to the same file).
 * Same options and guarantees; throws on failure after removing the temporary file.
 */
function writeFileAtomicSync(path, data, opts = {}) {
    const mode = opts.mode ?? 0o600;
    const fsync = opts.fsync ?? true;
    const dir = (0, node_path_1.dirname)(path);
    (0, node_fs_1.mkdirSync)(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
    const tmp = (0, node_path_1.join)(dir, tempName(path));
    let fd;
    try {
        fd = (0, node_fs_1.openSync)(tmp, 'wx', mode);
        (0, node_fs_1.writeFileSync)(fd, data);
        if (fsync)
            (0, node_fs_1.fsyncSync)(fd);
        (0, node_fs_1.closeSync)(fd);
        fd = undefined;
        if (process.platform !== 'win32')
            (0, node_fs_1.chmodSync)(tmp, mode);
        (0, node_fs_1.renameSync)(tmp, path);
    }
    catch (err) {
        if (fd !== undefined) {
            try {
                (0, node_fs_1.closeSync)(fd);
            }
            catch {
                // ignore
            }
        }
        (0, node_fs_1.rmSync)(tmp, { force: true });
        throw err;
    }
    if (fsync && process.platform !== 'win32') {
        try {
            const d = (0, node_fs_1.openSync)(dir, 'r');
            try {
                (0, node_fs_1.fsyncSync)(d);
            }
            finally {
                (0, node_fs_1.closeSync)(d);
            }
        }
        catch {
            // ignore
        }
    }
}
/** A JSON file that could not be parsed or did not pass validation. */
class JsonFileError extends Error {
    code = 'CORRUPT';
    path;
    constructor(path, message, options) {
        super(message, options);
        this.name = 'JsonFileError';
        this.path = path;
    }
}
exports.JsonFileError = JsonFileError;
/**
 * Read a small JSON state file. A missing file gives `empty()`. Other read errors (permissions, say) are thrown
 * as they are; only parse and validation failures follow `onCorrupt`.
 */
async function readJsonFile(path, opts) {
    let text;
    try {
        text = await (0, promises_1.readFile)(path, 'utf8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return opts.empty();
        throw err;
    }
    const parsed = parseJsonState(path, text, opts);
    if (parsed.ok)
        return parsed.value;
    if ((opts.onCorrupt ?? 'throw') === 'throw')
        throw parsed.error;
    let movedTo = quarantineTarget(path, opts);
    if (movedTo) {
        try {
            await (0, promises_1.rename)(path, movedTo);
        }
        catch (err) {
            if (err.code !== 'ENOENT')
                throw err;
            movedTo = undefined; // another reader moved it first
        }
    }
    return corruptToEmpty(path, movedTo, parsed.error, opts);
}
/** readJsonFile without a Promise, with the same options and behaviour. */
function readJsonFileSync(path, opts) {
    let text;
    try {
        text = (0, node_fs_1.readFileSync)(path, 'utf8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return opts.empty();
        throw err;
    }
    const parsed = parseJsonState(path, text, opts);
    if (parsed.ok)
        return parsed.value;
    if ((opts.onCorrupt ?? 'throw') === 'throw')
        throw parsed.error;
    let movedTo = quarantineTarget(path, opts);
    if (movedTo) {
        try {
            (0, node_fs_1.renameSync)(path, movedTo);
        }
        catch (err) {
            if (err.code !== 'ENOENT')
                throw err;
            movedTo = undefined; // another reader moved it first
        }
    }
    return corruptToEmpty(path, movedTo, parsed.error, opts);
}
function parseJsonState(path, text, opts) {
    try {
        const value = JSON.parse(text);
        if (!opts.validate || opts.validate(value))
            return { ok: true, value: value };
        return { ok: false, error: new JsonFileError(path, `JSON file failed validation: ${path}`) };
    }
    catch (err) {
        return { ok: false, error: new JsonFileError(path, `JSON file cannot be parsed: ${path}`, { cause: err }) };
    }
}
// Where to move a corrupt file for onCorrupt "quarantine"; undefined for "empty".
function quarantineTarget(path, opts) {
    return (opts.onCorrupt ?? 'throw') === 'quarantine'
        ? `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}-${(0, node_crypto_1.randomBytes)(3).toString('hex')}`
        : undefined;
}
function corruptToEmpty(path, movedTo, error, opts) {
    try {
        opts.onCorruptFile?.({ path, movedTo, error });
    }
    catch {
        // a failing logger does not change the result
    }
    return opts.empty();
}
/**
 * True when `err` says the connection was refused (`ECONNREFUSED`): nothing was listening, so the request never
 * reached the server. Looks at `err.code`, then through `cause` and `AggregateError.errors` (fetch wraps the
 * socket error in `cause`; a host with several addresses gives an AggregateError).
 */
function isConnectionRefused(err) {
    const seen = new Set();
    const visit = (e, depth) => {
        if (e === null || typeof e !== 'object' || depth > 4 || seen.has(e))
            return false;
        seen.add(e);
        const x = e;
        if (x.code === 'ECONNREFUSED')
            return true;
        if (Array.isArray(x.errors) && x.errors.some(inner => visit(inner, depth + 1)))
            return true;
        return visit(x.cause, depth + 1);
    };
    return visit(err, 0);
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
async function retryWhileRefused(fn, opts = {}) {
    const num = (v, d) => (v !== undefined && Number.isFinite(v) ? v : d);
    const attempts = Math.max(1, Math.floor(num(opts.attempts, 6)));
    const firstDelay = Math.max(0, num(opts.delayMs, 2000));
    const maxDelay = Math.max(0, num(opts.maxDelayMs, 10000));
    const isRetryable = opts.isRetryable ?? isConnectionRefused;
    const sleep = opts.sleep ?? abortableSleep;
    for (let attempt = 1;; attempt++) {
        opts.signal?.throwIfAborted();
        try {
            return await fn(attempt);
        }
        catch (err) {
            if (attempt >= attempts || !isRetryable(err))
                throw err;
            const waitMs = Math.min(firstDelay * 2 ** (attempt - 1), maxDelay);
            try {
                opts.onRetry?.({ attempt, waitMs, error: err });
            }
            catch {
                // a failing logger does not stop the retries
            }
            await sleep(waitMs, opts.signal);
        }
    }
}
function abortableSleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted)
            return reject(signal.reason);
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
