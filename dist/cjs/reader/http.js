"use strict";
// HTTP: GET only. The Discord REST client and the size-capped CDN downloader.
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchGet = fetchGet;
exports.retryAfter = retryAfter;
exports.apiGet = apiGet;
exports.isCdnUrl = isCdnUrl;
exports.cdnUrl = cdnUrl;
exports.fetchImage = fetchImage;
const constants_js_1 = require("./constants.js");
const py_js_1 = require("./py.js");
const EMPTY = new Uint8Array(0);
function reason(e) {
    if (e instanceof Error) {
        if (e.name === "TimeoutError" || e.name === "AbortError")
            return "timed out";
        const cause = e.cause;
        if (cause instanceof Error) {
            const code = cause.code;
            return typeof code === "string" ? code : cause.constructor.name;
        }
        return e.constructor.name;
    }
    return typeof e;
}
function assertGet(req) {
    if (req.method !== "GET")
        throw new TypeError("only GET requests are allowed");
}
/** Default Discord REST transport (fetch). Redirects are not followed. */
async function fetchGet(req, fetchImpl = fetch) {
    assertGet(req);
    try {
        const res = await fetchImpl(req.url, {
            method: "GET",
            headers: req.headers,
            redirect: "manual",
            signal: AbortSignal.timeout(constants_js_1.HTTP_TIMEOUT_MS),
        });
        const body = new Uint8Array(await res.arrayBuffer());
        return { status: res.status, headers: Object.fromEntries(res.headers), body };
    }
    catch (e) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, `cannot reach Discord: ${reason(e)}`);
    }
}
function decodeJson(body) {
    // Throws on invalid UTF-8, a BOM or invalid JSON (Python: ValueError)
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body));
}
/** Seconds to wait from a 429 response: JSON "retry_after", else the Retry-After header. */
function retryAfter(headers, body) {
    let loaded;
    let parsed = false;
    try {
        loaded = decodeJson(body);
        parsed = true;
    }
    catch {
        // not JSON: fall through to the header
    }
    if (parsed && (0, py_js_1.isDict)(loaded)) {
        const v = (0, py_js_1.get)(loaded, "retry_after");
        if (v !== undefined && v !== null) {
            const f = (0, py_js_1.pyFloat)(v); // TypeError for lists/objects propagates, as in Python
            if (f !== null)
                return f;
        }
    }
    for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === "retry-after") {
            return (0, py_js_1.pyFloat)(v);
        }
    }
    return null;
}
/** GET API + path with the bot token. 429 is retried once when the wait is short. */
async function apiGet(path, token, http, sleep) {
    const headers = { Authorization: "Bot " + token, "User-Agent": constants_js_1.USER_AGENT };
    for (let attempt = 0; attempt < 2; attempt++) {
        const { status, headers: respHeaders, body } = await http({ method: "GET", url: constants_js_1.API + path, headers });
        if (status === 429 && attempt === 0) {
            const wait = retryAfter(respHeaders, body);
            if (wait === null || wait > constants_js_1.RETRY_MAX_WAIT) {
                throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, "hit Discord's rate limit; wait a little and retry");
            }
            await sleep(wait);
            continue;
        }
        if (status === 401 || status === 403) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_AUTH, `Discord returned ${status} (check the token and the bot's channel permissions)`);
        }
        if (status === 404) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, "not found (404); check that the bot is in that server and the ID is right");
        }
        if (status !== 200)
            throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, `Discord returned ${status}`);
        try {
            return decodeJson(body);
        }
        catch {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, "Discord's response is not JSON");
        }
    }
    throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, "Discord's rate limit persisted");
}
/** True when url is https on a Discord CDN host (parsed the way fetch parses it). */
function isCdnUrl(url) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        return false;
    }
    return u.protocol === "https:" && constants_js_1.CDN_HOSTS.includes(u.hostname);
}
/** The attachment's URL when it is a Discord CDN URL, else null. */
function cdnUrl(a) {
    const v = (0, py_js_1.isDict)(a) ? (0, py_js_1.get)(a, "url") : undefined;
    const url = v === undefined || v === null || v === "" ? "" : (0, py_js_1.pyStr)(v);
    return isCdnUrl(url) ? url : null;
}
async function readCapped(res, cap) {
    if (!res.body)
        return EMPTY;
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            const room = cap - total;
            if (value.byteLength >= room) {
                chunks.push(value.subarray(0, room));
                total += room;
                break;
            }
            chunks.push(value);
            total += value.byteLength;
        }
    }
    finally {
        await reader.cancel().catch(() => undefined);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
        out.set(c, off);
        off += c.byteLength;
    }
    return out;
}
async function discard(res) {
    await res.body?.cancel().catch(() => undefined);
}
/**
 * Download one image from the CDN. Reads at most MAX_IMAGE_BYTES + 1 bytes. Redirects are followed
 * manually and only to CDN hosts; any other redirect is returned as its 3xx status.
 */
async function fetchImage(req, fetchImpl = fetch) {
    assertGet(req);
    let url = req.url;
    try {
        for (let hops = 0;; hops++) {
            const res = await fetchImpl(url, {
                method: "GET",
                headers: req.headers,
                redirect: "manual",
                signal: AbortSignal.timeout(constants_js_1.HTTP_TIMEOUT_MS),
            });
            if ([301, 302, 303, 307, 308].includes(res.status)) {
                const loc = res.headers.get("location");
                await discard(res);
                let next = null;
                if (loc) {
                    try {
                        next = new URL(loc, url).href;
                    }
                    catch {
                        next = null;
                    }
                }
                if (next === null || !isCdnUrl(next) || hops >= constants_js_1.MAX_REDIRECTS) {
                    return { status: res.status, headers: {}, body: EMPTY };
                }
                url = next;
                continue;
            }
            if (res.status < 200 || res.status >= 300) {
                await discard(res);
                return { status: res.status, headers: {}, body: EMPTY };
            }
            const body = await readCapped(res, constants_js_1.MAX_IMAGE_BYTES + 1);
            return { status: res.status, headers: Object.fromEntries(res.headers), body };
        }
    }
    catch (e) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_HTTP, `cannot reach the image host (Discord CDN): ${reason(e)}`);
    }
}
