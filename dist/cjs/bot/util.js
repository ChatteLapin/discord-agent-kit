"use strict";
/**
 * Small utilities bots keep rewriting, with no Discord dependency: rate limits, per-key queues and
 * busy keys, error messages, reading secret files, and writing and reading small state files.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.JsonFileError = exports.SecretFileError = void 0;
exports.errorMessage = errorMessage;
exports.createRateLimiter = createRateLimiter;
exports.createKeyedQueue = createKeyedQueue;
exports.createBusyKeys = createBusyKeys;
exports.readSecretFile = readSecretFile;
exports.writeFileAtomic = writeFileAtomic;
exports.writeFileAtomicSync = writeFileAtomicSync;
exports.readJsonFile = readJsonFile;
exports.readJsonFileSync = readJsonFileSync;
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
async function writeAtomicNow(path, data, opts) {
    const mode = opts.mode ?? 0o600;
    const fsync = opts.fsync ?? true;
    const dir = (0, node_path_1.dirname)(path);
    await (0, promises_1.mkdir)(dir, { recursive: true, mode: opts.dirMode ?? 0o700 });
    const tmp = (0, node_path_1.join)(dir, `.${(0, node_path_1.basename)(path)}.${process.pid}.${(0, node_crypto_1.randomBytes)(6).toString('hex')}.tmp`);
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
    const tmp = (0, node_path_1.join)(dir, `.${(0, node_path_1.basename)(path)}.${process.pid}.${(0, node_crypto_1.randomBytes)(6).toString('hex')}.tmp`);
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
    const movedTo = quarantineTarget(path, opts);
    if (movedTo)
        await (0, promises_1.rename)(path, movedTo);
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
    const movedTo = quarantineTarget(path, opts);
    if (movedTo)
        (0, node_fs_1.renameSync)(path, movedTo);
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
