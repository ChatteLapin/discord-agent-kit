"use strict";
// Timestamp parsing and local-time formatting.
// Times are handled as Date (epoch milliseconds) and rendered in the process's local time zone.
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseTs = parseTs;
exports.parseSince = parseSince;
exports.snowflakeTime = snowflakeTime;
exports.localIsoSeconds = localIsoSeconds;
exports.localIsoMinutesCompact = localIsoMinutesCompact;
exports.localShort = localShort;
exports.formatUnixSeconds = formatUnixSeconds;
const constants_js_1 = require("./constants.js");
const py_js_1 = require("./py.js");
// datetime.min / datetime.max in UTC (years 1..9999)
const MIN_MS = -62135596800000;
const MAX_MS = 253402300799999;
const ISO_RE = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?(?:\.(\d+))?(Z|[+-]\d\d:?\d\d)?$/;
const DATE_RE = /^(\d{4})-(\d\d)-(\d\d)$|^(\d{4})(\d\d)(\d\d)$/;
function daysInMonth(y, m) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 0;
}
function localMs(y, mo, d, h, mi, s, ms) {
    const dt = new Date(2000, 0, 1, 0, 0, 0, 0);
    dt.setFullYear(y, mo - 1, d); // setFullYear keeps years 1..99 literal
    dt.setHours(h, mi, s, ms);
    return dt.getTime();
}
function utcMs(y, mo, d, h, mi, s, ms) {
    const dt = new Date(0);
    dt.setUTCFullYear(y, mo - 1, d);
    dt.setUTCHours(h, mi, s, ms);
    return dt.getTime();
}
function checkDate(y, mo, d, s) {
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) {
        throw new RangeError(`Invalid isoformat string: ${JSON.stringify(s)}`);
    }
}
/**
 * Parse the ISO forms Discord and people use ("Z", 3- or 6-digit fractions, no seconds, "+0900").
 * defaultTail applies when no offset is given; "" means local time.
 * Throws RangeError for an invalid value (Python ValueError) and TypeError for a non-string.
 */
function parseIso(s, defaultTail) {
    if (typeof s !== "string")
        throw new TypeError("expected a string timestamp");
    const t = (0, py_js_1.pyStrip)(s);
    const m = ISO_RE.exec(t);
    if (!m) {
        // date only (the Python version fell back to datetime.fromisoformat)
        const dm = DATE_RE.exec(t);
        if (!dm)
            throw new RangeError(`Invalid isoformat string: ${JSON.stringify(s)}`);
        const [y, mo, d] = [Number(dm[1] ?? dm[4]), Number(dm[2] ?? dm[5]), Number(dm[3] ?? dm[6])];
        checkDate(y, mo, d, s);
        return new Date(localMs(y, mo, d, 0, 0, 0, 0));
    }
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4]);
    const mi = Number(m[5]);
    const sec = Number(m[6] ?? "0");
    const us = Number((m[7] ?? "0").padEnd(6, "0").slice(0, 6));
    checkDate(y, mo, d, s);
    if (h > 23)
        throw new RangeError("hour must be in 0..23");
    if (mi > 59)
        throw new RangeError("minute must be in 0..59");
    if (sec > 59)
        throw new RangeError("second must be in 0..59");
    const ms = Math.floor(us / 1000);
    const tail = m[8] ?? defaultTail;
    if (tail === "")
        return new Date(localMs(y, mo, d, h, mi, sec, ms));
    let offsetMin = 0;
    if (tail !== "Z") {
        const om = /^([+-])(\d\d):?(\d\d)$/.exec(tail);
        if (!om)
            throw new RangeError(`Invalid isoformat string: ${JSON.stringify(s)}`);
        const total = Number(om[2]) * 60 + Number(om[3]);
        if (total >= 24 * 60)
            throw new RangeError("offset must be strictly between -24h and 24h");
        offsetMin = om[1] === "-" ? -total : total;
    }
    return new Date(utcMs(y, mo, d, h, mi, sec, ms) - offsetMin * 60000);
}
/** Parse a Discord timestamp (UTC when no offset is given), e.g. 2026-12-03T05:05:00.123000+00:00. */
function parseTs(s) {
    return parseIso(s, "+00:00");
}
const UNIT_MS = { m: 60000n, h: 3600000n, d: 86400000n };
const MAX_DELTA_MS = 999999999n * 86400000n; // timedelta's limit
/** --since: 30m / 6h / 2d, or an ISO time (local time when no offset is given). */
function parseSince(s, now) {
    const m = /^(\p{Nd}+)([mhd])$/u.exec(s);
    if (m) {
        const n = BigInt((0, py_js_1.ndToAscii)(m[1] ?? "0"));
        const delta = n * (UNIT_MS[m[2] ?? "m"] ?? 0n);
        const result = BigInt(now.getTime()) - delta;
        if (delta > MAX_DELTA_MS || result < -8640000000000000n) {
            throw new constants_js_1.ArgumentTypeError(`--since is too large: ${s}`);
        }
        const d = new Date(Number(result));
        if (Number.isNaN(d.getTime()) || d.getFullYear() < 1) {
            throw new constants_js_1.ArgumentTypeError(`--since is too large: ${s}`);
        }
        return d;
    }
    try {
        return parseIso(s, "");
    }
    catch (e) {
        if (e instanceof RangeError) {
            throw new constants_js_1.ArgumentTypeError(`--since must look like 30m / 6h / 2d or 2026-12-03T14:00: ${s}`);
        }
        throw e;
    }
}
/** The creation time of a snowflake ID, or null when it is not an integer (Python int()). */
function snowflakeTime(sid) {
    let n = null;
    if (typeof sid === "string")
        n = (0, py_js_1.pyIntStr)(sid);
    else if (typeof sid === "number" && Number.isFinite(sid))
        n = BigInt(Math.trunc(sid));
    else if (typeof sid === "boolean")
        n = sid ? 1n : 0n;
    if (n === null)
        return null;
    const ms = (n >> 22n) + constants_js_1.DISCORD_EPOCH_MS;
    if (ms < BigInt(MIN_MS) || ms > BigInt(MAX_MS)) {
        // datetime.fromtimestamp raised here in the Python version (not caught)
        throw new RangeError("year is out of range");
    }
    return new Date(Number(ms));
}
const pad = (n, w = 2) => String(n).padStart(w, "0");
function localOffset(d, colon) {
    const off = -d.getTimezoneOffset();
    const sign = off < 0 ? "-" : "+";
    const a = Math.abs(off);
    return `${sign}${pad(Math.floor(a / 60))}${colon ? ":" : ""}${pad(a % 60)}`;
}
/** Local time as isoformat(timespec="seconds"), e.g. 2026-12-03T14:50:00+09:00. */
function localIsoSeconds(d) {
    return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${localOffset(d, true)}`;
}
/** Local time as strftime("%Y-%m-%dT%H:%M%z"), e.g. 2026-12-03T15:00+0900. */
function localIsoMinutesCompact(d) {
    return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}${localOffset(d, false)}`;
}
/** Local time as strftime("%Y-%m-%d %H:%M"). */
function localShort(d) {
    return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** "<t:unix>" -> local time, or null when Python's datetime would refuse the value. */
function formatUnixSeconds(digits) {
    const ms = BigInt((0, py_js_1.ndToAscii)(digits)) * 1000n;
    if (ms > BigInt(MAX_MS) + 86400000n)
        return null;
    const d = new Date(Number(ms));
    if (Number.isNaN(d.getTime()) || d.getFullYear() > 9999)
        return null;
    return localShort(d);
}
