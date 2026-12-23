"use strict";
// Extracting text from messages, sanitising it and redacting secrets / personal data.
//
// The redaction patterns were ported from Python's `re`, where \w, \d, \s and \b are Unicode-aware
// on str patterns and re.I adds a few non-ASCII case matches. JavaScript's are ASCII-only, so the
// classes below spell out the Python meaning explicitly (all patterns use the `u` flag):
//   \d  -> \p{Nd}                       (Python: Unicode decimal digits)
//   \w  -> [\p{L}\p{N}_]                (Python: str.isalnum() or "_")
//   \s  -> PY_SPACE                     (Python: str.isspace(), includes \x1c-\x1f and \x85)
//   \b  -> lookarounds over [\p{L}\p{N}_]
//   re.I on ASCII letters -> explicit classes; Python also matches "\u0130" "\u0131" for i/I, "\u017f" for s/S
//   and the Kelvin sign "K" for k/K, both in literals and in ranges such as [A-Za-z] or [!-~].
Object.defineProperty(exports, "__esModule", { value: true });
exports.REDACTIONS = void 0;
exports.componentTexts = componentTexts;
exports.displayName = displayName;
exports.authorLabel = authorLabel;
exports.replaceMarkup = replaceMarkup;
exports.redact = redact;
exports.cleanText = cleanText;
exports.oneLine = oneLine;
exports.messageText = messageText;
exports.toRecords = toRecords;
exports.applyBudget = applyBudget;
const constants_js_1 = require("./constants.js");
const py_js_1 = require("./py.js");
const time_js_1 = require("./time.js");
const W = "[\\p{L}\\p{N}_]";
const D = "\\p{Nd}";
const S = `[${py_js_1.PY_SPACE_CHARS}]`;
const NOT_S = `[^${py_js_1.PY_SPACE_CHARS}]`;
const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
// Characters that Python's re.I matches in addition to ASCII letters
const I_EXTRA = { i: "\u0130\u0131", s: "\u017f", k: "\u212a" };
const ALNUM_I = "A-Za-z0-9\u0130\u0131\u017f\u212a";
const PRINTABLE_I = "!-~\u0130\u0131\u017f\u212a";
/** A case-insensitive ASCII word, matched the way Python's re.I matches it. */
function ci(word) {
    let out = "";
    for (const c of word) {
        if (/[A-Za-z]/.test(c)) {
            const lo = c.toLowerCase();
            out += `[${lo}${c.toUpperCase()}${I_EXTRA[lo] ?? ""}]`;
        }
        else {
            out += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
        }
    }
    return out;
}
const re = (src) => new RegExp(src, "gu");
// Applied in order: secret shapes first, personal-data shapes after.
exports.REDACTIONS = [
    // Discord webhook URLs (re.I)
    [re(`${ci("http")}${ci("s")}?://(?:[\\p{L}\\p{N}_-]+\\.)?${ci("discord")}(?:${ci("app")})?\\.${ci("com")}` +
            `/${ci("api")}(?:/${ci("v")}${D}+)?/${ci("webhooks")}/${NOT_S}+`), constants_js_1.KEY],
    // Discord bot tokens
    [re(`${B}[A-Za-z0-9_-]{23,28}\\.[A-Za-z0-9_-]{6,7}\\.[A-Za-z0-9_-]{27,}`), constants_js_1.KEY],
    // JWT
    [re(`${B}eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`), constants_js_1.KEY],
    [re(`${B}(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}`), constants_js_1.KEY],
    [re(`${B}(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})`), constants_js_1.KEY],
    [re(`${B}xox[abprs]-[A-Za-z0-9-]{10,}`), constants_js_1.KEY],
    [re(`${B}AKIA[0-9A-Z]{16}${B}`), constants_js_1.KEY],
    // key=value, also quoted as in JSON. A lookbehind instead of \b so prefixes such as read_token=… are caught too.
    // Only ASCII values of 6+ characters (prose such as "token: expired" in other scripts stays).
    [re(`(?<![${ALNUM_I}])(${ci("password")}|${ci("passwd")}|${ci("pwd")}|${ci("secret")}|${ci("token")}|` +
            `${ci("api")}[_-]?${ci("key")})(["']?${S}*[:=]${S}*["']?)[${PRINTABLE_I}]{6,}`), "$1$2" + constants_js_1.KEY],
    // e-mail addresses
    [re(`[\\p{L}\\p{N}_.+-]+@[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)+`), constants_js_1.PII],
    // card numbers with separators
    [re(`(?<!${D})${D}{4}[ -]${D}{4}[ -]${D}{4}[ -]${D}{1,7}(?!${D})`), constants_js_1.PII],
    // phone numbers (Japanese formats)
    [re(`(?<!${D})(?:0${D}{1,4}-${D}{1,4}-${D}{3,4}|0[5789]0${D}{8}|\\+81[- ]?${D}{1,4}[- ]?${D}{1,4}[- ]?${D}{3,4})(?!${D})`),
        constants_js_1.PII],
    // 12-digit national IDs and 13-16 digit card numbers. 17+ digit Discord IDs and 13-digit
    // numbers starting with 1 (Unix epoch milliseconds) are kept.
    [re(`(?<![${D}.])(?!1${D}{12}(?![${D}.]))${D}{12,16}(?![${D}.])`), constants_js_1.PII],
];
// 32+ character runs mixing letters and digits (API keys...). Git SHAs and long slugs are kept.
const LONG_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
const HEX_DIGEST = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Line separators become \n; other control and bidi characters are removed (no forged lines), and so are
// tag characters (U+E0000-E007F): invisible to people, but a model can read text hidden in them.
const LINE_BREAKS = /\r\n|[\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/g;
const CONTROL_CHARS = /[\x00-\x08\x0e-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]|\udb40[\udc00-\udc7f]/g;
function componentTexts(comps) {
    const out = [];
    for (const c of (0, py_js_1.pyIter)(comps)) {
        if (!(0, py_js_1.isDict)(c))
            continue;
        const t = (0, py_js_1.get)(c, "type");
        if (t === 10 && (0, py_js_1.truthy)((0, py_js_1.get)(c, "content"))) { // Text Display
            out.push(c.content);
        }
        else if (t === 2 && (0, py_js_1.truthy)((0, py_js_1.get)(c, "label"))) { // Button
            out.push(`[button: ${(0, py_js_1.pyStr)(c.label)}]`);
        }
        else if (t === 3 || t === 5 || t === 6 || t === 7 || t === 8) { // select menus
            out.push("[select]");
        }
        else if (t === 11 || t === 12) { // Thumbnail / Media Gallery
            out.push("[image]");
        }
        else if (t === 13) { // File
            out.push("[file]");
        }
        out.push(...componentTexts((0, py_js_1.or)((0, py_js_1.get)(c, "components"), [])));
        const acc = (0, py_js_1.get)(c, "accessory");
        if ((0, py_js_1.isDict)(acc))
            out.push(...componentTexts([acc]));
    }
    return out;
}
function displayName(user) {
    const name = (0, py_js_1.or)((0, py_js_1.get)(user, "global_name"), null) ?? (0, py_js_1.or)((0, py_js_1.get)(user, "username"), "?");
    return oneLine((0, py_js_1.pyStr)(name));
}
function authorLabel(m) {
    const a = (0, py_js_1.or)((0, py_js_1.get)(m, "author"), {});
    if ((0, py_js_1.truthy)((0, py_js_1.get)(m, "webhook_id"))) {
        return `${oneLine((0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)(a, "username"), "webhook")))} (webhook)`;
    }
    if ((0, py_js_1.truthy)((0, py_js_1.get)(a, "bot")))
        return `${displayName(a)} (bot)`;
    const name = displayName(a);
    // The last marker is the real one: a person may call themselves "monitor (webhook)".
    return /\(\s*(?:webhook|bot|user)\s*\)/i.test(name.normalize("NFKC")) ? `${name} (user)` : name;
}
function replaceMarkup(text, m) {
    const names = new Map();
    for (const u of (0, py_js_1.pyIter)((0, py_js_1.get)(m, "mentions"))) {
        if ((0, py_js_1.isDict)(u))
            names.set((0, py_js_1.pyStr)((0, py_js_1.get)(u, "id")), displayName(u));
    }
    let t = text.replace(/<@!?(\p{Nd}+)>/gu, (_all, id) => "@" + (names.get(id) ?? "user"));
    t = t.replace(/<@&\p{Nd}+>/gu, "@role");
    t = t.replace(/<#\p{Nd}+>/gu, "#channel");
    t = t.replace(/<a?(:[\p{L}\p{N}_]+:)\p{Nd}+>/gu, "$1");
    t = t.replace(/<t:(\p{Nd}+)(?::[tTdDfFR])?>/gu, (all, digits) => (0, time_js_1.formatUnixSeconds)(digits) ?? all);
    return t;
}
function redact(text) {
    let t = text;
    for (const [pat, repl] of exports.REDACTIONS)
        t = t.replace(pat, repl);
    return t.replace(LONG_TOKEN, (s) => {
        if (!(/[A-Za-z]/.test(s) && /[0-9]/.test(s)))
            return s;
        if (HEX_DIGEST.test(s))
            return s; // git SHA-1 / SHA-256
        if (s.split(/[-_]/).every((seg) => seg.length < 16))
            return s; // long slug with separators
        return constants_js_1.KEY;
    });
}
/** Normalise line breaks to \n and remove other control and direction-changing characters. */
function cleanText(text) {
    return text.replace(LINE_BREAKS, "\n").replace(CONTROL_CHARS, "");
}
function oneLine(text) {
    return cleanText(text).replaceAll("\n", " ");
}
function bodyParts(m) {
    const parts = [];
    if ((0, py_js_1.truthy)((0, py_js_1.get)(m, "content")))
        parts.push((0, py_js_1.pyStr)(m.content));
    for (const e of (0, py_js_1.pyIter)((0, py_js_1.get)(m, "embeds"))) {
        for (const k of ["title", "description"]) {
            if ((0, py_js_1.truthy)((0, py_js_1.get)(e, k)))
                parts.push((0, py_js_1.pyStr)(e[k]));
        }
        for (const f of (0, py_js_1.pyIter)((0, py_js_1.get)(e, "fields"))) {
            parts.push(`${(0, py_js_1.pyStr)((0, py_js_1.getOr)(f, "name", ""))}: ${(0, py_js_1.pyStr)((0, py_js_1.getOr)(f, "value", ""))}`);
        }
        const footer = (0, py_js_1.get)((0, py_js_1.or)((0, py_js_1.get)(e, "footer"), {}), "text");
        if ((0, py_js_1.truthy)(footer))
            parts.push((0, py_js_1.pyStr)(footer));
    }
    parts.push(...componentTexts((0, py_js_1.or)((0, py_js_1.get)(m, "components"), [])));
    for (const a of (0, py_js_1.pyIter)((0, py_js_1.get)(m, "attachments"))) {
        // filename only: the (signed) URL is never printed
        parts.push(`[attachment: ${oneLine((0, py_js_1.pyStr)((0, py_js_1.getOr)(a, "filename", "?")))}]`);
    }
    if ((0, py_js_1.truthy)((0, py_js_1.get)(m, "sticker_items")))
        parts.push("[sticker]");
    const poll = (0, py_js_1.get)(m, "poll");
    if ((0, py_js_1.isDict)(poll)) {
        const q = (0, py_js_1.or)((0, py_js_1.get)((0, py_js_1.or)((0, py_js_1.get)(poll, "question"), {}), "text"), "");
        parts.push(`[poll: ${(0, py_js_1.pyStr)(q)}]`);
    }
    return parts;
}
function messageText(m) {
    const parts = bodyParts(m);
    for (const snap of (0, py_js_1.pyIter)((0, py_js_1.get)(m, "message_snapshots"))) { // forwarded messages
        const inner = (0, py_js_1.or)((0, py_js_1.get)((0, py_js_1.or)(snap, {}), "message"), {});
        const sub = bodyParts(inner);
        if (sub.length)
            parts.push("[forwarded] " + (0, py_js_1.pyJoin)(sub, "\n"));
    }
    let text = redact(replaceMarkup(cleanText((0, py_js_1.pyJoin)(parts.filter(py_js_1.truthy), "\n")), m));
    if ((0, py_js_1.cpLen)(text) > constants_js_1.MSG_MAX_CHARS)
        text = (0, py_js_1.cpSlice)(text, constants_js_1.MSG_MAX_CHARS) + "…(truncated)";
    return text;
}
function toRecords(messages, authorIds = false) {
    const recs = [];
    for (const m of messages) {
        const ts = (0, time_js_1.parseTs)((0, py_js_1.getOr)(m, "timestamp", ""));
        const r = { time: (0, time_js_1.localIsoSeconds)(ts), author: redact(authorLabel(m)), text: messageText(m) };
        if (authorIds) {
            // Display names can change, so member matching uses IDs (only with --author-ids)
            const aid = (0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)((0, py_js_1.or)((0, py_js_1.get)(m, "author"), {}), "id"), ""));
            r.author_id = (0, py_js_1.asciiDigits)(aid) ? aid : "";
        }
        recs.push(r);
    }
    return recs;
}
/** Drop the oldest records once the size budget is exceeded. Returns [kept, omittedCount]. */
function applyBudget(recs, maxChars = constants_js_1.TOTAL_MAX_CHARS) {
    const kept = [];
    let total = 0;
    for (let i = recs.length - 1; i >= 0; i--) {
        const r = recs[i];
        // + 2 per further line: they are printed indented
        const size = (0, py_js_1.cpLen)(r.text) + 2 * (r.text.split("\n").length - 1) + (0, py_js_1.cpLen)(r.author) + 24;
        if (kept.length && total + size > maxChars)
            break;
        kept.push(r);
        total += size;
    }
    kept.reverse();
    return [kept, recs.length - kept.length];
}
