"use strict";
/**
 * A small Discord REST client on top of fetch: no gateway connection, no discord.js, no dependencies.
 * For bots and services that only send (notifications, webhooks, HTTP interactions).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DiscordHTTPError = exports.DISCORD_API = void 0;
exports.createDiscordRest = createDiscordRest;
const errors_js_1 = require("../bot/errors.js");
exports.DISCORD_API = 'https://discord.com/api/v10';
/** A failed Discord HTTP request. `code` is Discord's JSON error code, so `discordErrorCode()` works on it. */
class DiscordHTTPError extends Error {
    status;
    code;
    method;
    /** Request URL with webhook and interaction tokens removed. */
    url;
    /** Discord's response body (JSON when it was JSON). */
    body;
    /** Set when the request failed on a rate limit longer than maxWaitMs. */
    retryAfterMs;
    constructor(init) {
        const b = init.body;
        const detail = b && typeof b === 'object' && typeof b.message === 'string' ? `: ${b.message}` : '';
        const url = (0, errors_js_1.redactDiscordUrl)(init.url);
        super(init.status === 0 ? `${init.method} ${url} failed${detail}` : `${init.method} ${url} returned ${init.status}${detail}`);
        this.name = 'DiscordHTTPError';
        this.status = init.status;
        if (b && typeof b === 'object' && typeof b.code === 'number')
            this.code = b.code;
        this.method = init.method;
        this.url = url;
        this.body = init.body;
        if (init.retryAfterMs !== undefined)
            this.retryAfterMs = init.retryAfterMs;
    }
}
exports.DiscordHTTPError = DiscordHTTPError;
function parse(text) {
    if (text === '')
        return null;
    try {
        return JSON.parse(text);
    }
    catch {
        return text;
    }
}
function waitMs(body, header) {
    const v = body?.retry_after;
    if (typeof v === 'number' && v >= 0)
        return Math.ceil(v * 1000);
    const h = header === null ? NaN : Number(header);
    return Number.isFinite(h) && h >= 0 ? Math.ceil(h * 1000) : null;
}
function encode(opts) {
    if (opts.files?.length) {
        const form = new FormData();
        const payload = { ...opts.body,
            attachments: opts.files.map((f, id) => ({ id, filename: f.name, ...(f.description ? { description: f.description } : {}) })) };
        form.append('payload_json', JSON.stringify(payload));
        opts.files.forEach((f, i) => {
            const blob = f.data instanceof Blob ? f.data
                : new Blob([f.data], f.contentType ? { type: f.contentType } : {});
            form.append(`files[${i}]`, blob, f.name);
        });
        return { body: form };
    }
    if (opts.body === undefined)
        return {};
    return { body: JSON.stringify(opts.body), contentType: 'application/json' };
}
/**
 * Create a REST client. Rate limits (429) are waited out when short (up to maxWaitMs); 5xx and network
 * errors are retried with a short backoff for idempotent methods only (see `retryUnsafe`), and failures throw DiscordHTTPError with tokens removed from
 * the URL. The token never appears in errors.
 */
function createDiscordRest(options = {}) {
    const base = (options.apiBase ?? exports.DISCORD_API).replace(/\/+$/, '');
    const timeoutMs = options.timeoutMs ?? 15000;
    const maxRetries = options.maxRetries ?? 2;
    const maxWaitMs = options.maxWaitMs ?? 10000;
    const doFetch = options.fetch ?? globalThis.fetch;
    const sleep = options.sleep ?? ((ms) => new Promise(r => setTimeout(r, ms)));
    const userAgent = options.userAgent ?? 'DiscordBot (https://github.com/ChatteLapin/discord-agent-kit, 0.3)';
    async function request(method, path, opts = {}) {
        let url = /^https:\/\//.test(path) ? path : base + (path.startsWith('/') ? path : '/' + path);
        if (opts.query) {
            const q = new URLSearchParams();
            for (const [k, v] of Object.entries(opts.query))
                if (v !== undefined)
                    q.set(k, String(v));
            const s = q.toString();
            if (s)
                url += (url.includes('?') ? '&' : '?') + s;
        }
        const headers = { 'User-Agent': userAgent };
        // The bot token only ever goes to the API base (an absolute URL elsewhere is sent without it).
        const toApi = url === base || url.startsWith(base + '/') || url.startsWith(base + '?');
        if ((opts.auth ?? true) && options.token && toApi)
            headers.Authorization = `Bot ${options.token}`;
        const retryable = opts.retryUnsafe ?? ['GET', 'HEAD', 'PUT', 'DELETE'].includes(method.toUpperCase());
        if (opts.reason)
            headers['X-Audit-Log-Reason'] = encodeURIComponent(opts.reason);
        const { body, contentType } = encode(opts);
        if (contentType)
            headers['Content-Type'] = contentType;
        for (let attempt = 0;; attempt++) {
            let res;
            let raw;
            try {
                res = await doFetch(url, { method, headers, ...(body !== undefined ? { body } : {}), signal: AbortSignal.timeout(timeoutMs) });
                raw = await res.text(); // may fail too: the connection can break after the headers
            }
            catch (err) {
                if (retryable && attempt < maxRetries) {
                    await sleep(250 * 2 ** attempt);
                    continue;
                }
                const timeout = err?.name === 'TimeoutError';
                throw new DiscordHTTPError({ status: 0, method, url, body: { message: timeout ? 'timed out' : 'network error' } });
            }
            const data = parse(raw);
            if (res.status === 429) {
                const wait = waitMs(data, res.headers.get('retry-after'));
                if (attempt < maxRetries && wait !== null && wait <= maxWaitMs) {
                    await sleep(wait);
                    continue;
                }
                throw new DiscordHTTPError({ status: 429, method, url, body: data, ...(wait !== null ? { retryAfterMs: wait } : {}) });
            }
            if (res.status >= 500 && retryable && attempt < maxRetries) {
                await sleep(250 * 2 ** attempt);
                continue;
            }
            if (res.status >= 400)
                throw new DiscordHTTPError({ status: res.status, method, url, body: data });
            return data;
        }
    }
    return {
        request,
        get: (p, o) => request('GET', p, o),
        post: (p, b, o) => request('POST', p, { ...o, body: b }),
        patch: (p, b, o) => request('PATCH', p, { ...o, body: b }),
        put: (p, b, o) => request('PUT', p, { ...o, body: b }),
        delete: (p, o) => request('DELETE', p, o),
    };
}
