"use strict";
// Reading channels, threads and messages from Discord (after the allowlist checks).
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkGuild = checkGuild;
exports.checkThread = checkThread;
exports.fetchMessages = fetchMessages;
exports.threadLast = threadLast;
exports.fetchThreads = fetchThreads;
exports.threadRecords = threadRecords;
const constants_js_1 = require("./constants.js");
const http_js_1 = require("./http.js");
const py_js_1 = require("./py.js");
const text_js_1 = require("./text.js");
const time_js_1 = require("./time.js");
/** Check that the channel belongs to the configured guild before anything is read. */
async function checkGuild(channelId, guildId, token, http, sleep) {
    const ch = await (0, http_js_1.apiGet)(`/channels/${channelId}`, token, http, sleep);
    if (!(0, py_js_1.isDict)(ch) || (0, py_js_1.pyStr)((0, py_js_1.get)(ch, "guild_id")) !== guildId) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "the channel does not belong to the server listed in the config; stopping without reading");
    }
    return ch;
}
/** Check that the thread lives under the allowlisted channel (same guild, parent, thread type). */
async function checkThread(threadId, parentId, guildId, token, http, sleep) {
    const th = await (0, http_js_1.apiGet)(`/channels/${threadId}`, token, http, sleep);
    if (!(0, py_js_1.isDict)(th) || (0, py_js_1.pyStr)((0, py_js_1.get)(th, "guild_id")) !== guildId || (0, py_js_1.pyStr)((0, py_js_1.get)(th, "parent_id")) !== parentId ||
        !constants_js_1.THREAD_TYPES.includes((0, py_js_1.get)(th, "type"))) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "that thread is not under this alias's channel; stopping without reading");
    }
    return th;
}
/** Fetch newest first, return oldest first. */
async function fetchMessages(channelId, limit, since, token, http, sleep) {
    const out = [];
    let before = null;
    while (out.length < limit) {
        const n = Math.min(constants_js_1.PAGE_SIZE, limit - out.length);
        const q = `?limit=${n}` + (before ? `&before=${before}` : "");
        const page = await (0, http_js_1.apiGet)(`/channels/${channelId}/messages${q}`, token, http, sleep);
        if (!Array.isArray(page) || page.length === 0)
            break;
        let stop = false;
        for (const m of page) {
            if (since !== null && (0, time_js_1.parseTs)((0, py_js_1.getOr)(m, "timestamp", "")).getTime() < since.getTime()) {
                stop = true;
                break;
            }
            out.push(m);
        }
        if (stop || page.length < n)
            break;
        const last = page[page.length - 1];
        if (!(0, py_js_1.isDict)(last) || !Object.hasOwn(last, "id"))
            throw new TypeError("message without an id"); // Python: KeyError
        before = (0, py_js_1.pyStr)(last.id);
    }
    out.reverse();
    return out;
}
/**
 * A thread's last activity (last message, or creation time). The archive time can be up to 7 days
 * after the last message, so it is used only when there is no last message ID.
 */
function threadLast(t) {
    const times = [];
    for (const x of [(0, time_js_1.snowflakeTime)((0, py_js_1.get)(t, "last_message_id")), (0, time_js_1.snowflakeTime)((0, py_js_1.get)(t, "id"))]) {
        if (x)
            times.push(x);
    }
    const meta = (0, py_js_1.or)((0, py_js_1.get)(t, "thread_metadata"), {});
    if (!(0, py_js_1.truthy)((0, py_js_1.get)(t, "last_message_id")) && (0, py_js_1.truthy)((0, py_js_1.get)(meta, "archive_timestamp"))) {
        try {
            times.push((0, time_js_1.parseTs)((0, py_js_1.get)(meta, "archive_timestamp")));
        }
        catch (e) {
            if (!(e instanceof RangeError))
                throw e;
        }
    }
    if (!times.length)
        return new Date(0);
    return times.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
}
/** Threads under the channel (active + archived public), newest activity first. */
async function fetchThreads(channelId, guildId, limit, since, token, http, sleep) {
    const active = await (0, http_js_1.apiGet)(`/guilds/${guildId}/threads/active`, token, http, sleep);
    const found = new Map(); // insertion order (object keys would reorder numeric IDs)
    for (const t of (0, py_js_1.pyIter)((0, py_js_1.get)((0, py_js_1.or)(active, {}), "threads"))) {
        if ((0, py_js_1.isDict)(t) && (0, py_js_1.pyStr)((0, py_js_1.get)(t, "parent_id")) === channelId)
            found.set((0, py_js_1.pyStr)((0, py_js_1.get)(t, "id")), t);
    }
    let before = null;
    let archived = 0;
    while (archived < limit) {
        const q = `?limit=${constants_js_1.PAGE_SIZE}` + ((0, py_js_1.truthy)(before) ? `&before=${(0, py_js_1.pyQuote)(before)}` : "");
        const page = (0, py_js_1.or)(await (0, http_js_1.apiGet)(`/channels/${channelId}/threads/archived/public${q}`, token, http, sleep), {});
        const ts = (0, py_js_1.pyIter)((0, py_js_1.get)(page, "threads")).filter(py_js_1.isDict);
        for (const t of ts) {
            const id = (0, py_js_1.pyStr)((0, py_js_1.get)(t, "id"));
            if (!found.has(id))
                found.set(id, t);
        }
        archived += ts.length;
        if (!ts.length || !(0, py_js_1.truthy)((0, py_js_1.get)(page, "has_more")))
            break;
        const last = (0, py_js_1.get)((0, py_js_1.or)((0, py_js_1.get)(ts[ts.length - 1], "thread_metadata"), {}), "archive_timestamp");
        if (!(0, py_js_1.truthy)(last) || (since !== null && (0, time_js_1.parseTs)(last).getTime() < since.getTime()))
            break;
        before = last;
    }
    const keyed = [...found.values()].map((t) => ({ t, last: threadLast(t).getTime() }));
    keyed.sort((a, b) => b.last - a.last); // stable, like Python's sorted(reverse=True)
    let threads = keyed;
    if (since !== null)
        threads = threads.filter((x) => x.last >= since.getTime());
    return threads.slice(0, limit).map((x) => x.t);
}
function threadRecords(threads) {
    return threads.map((t) => {
        const meta = (0, py_js_1.or)((0, py_js_1.get)(t, "thread_metadata"), {});
        const msgCount = (0, py_js_1.get)(t, "message_count");
        return {
            id: (0, py_js_1.pyStr)((0, py_js_1.get)(t, "id")),
            name: (0, text_js_1.redact)((0, text_js_1.oneLine)((0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)(t, "name"), "")))),
            last: (0, time_js_1.localIsoSeconds)(threadLast(t)),
            messages: msgCount === undefined ? null : msgCount,
            archived: (0, py_js_1.truthy)((0, py_js_1.get)(meta, "archived")),
        };
    });
}
