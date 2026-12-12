"use strict";
/** Text helpers: Discord's limits, clipping and splitting long text. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DISCORD_CHUNK = exports.DISCORD_LIMITS = void 0;
exports.clip = clip;
exports.splitForDiscord = splitForDiscord;
/** Limits enforced by Discord (characters unless noted). */
exports.DISCORD_LIMITS = {
    content: 2000,
    embedDescription: 4096,
    buttonLabel: 80,
    buttonsPerRow: 5,
    actionRows: 5,
    customId: 100,
    selectOptions: 25,
    selectOptionLabel: 100,
    selectOptionValue: 100,
    selectOptionDescription: 100,
    selectPlaceholder: 150,
    modalTitle: 45,
    textInputLabel: 45,
    textInputValue: 4000,
    threadName: 100,
    mediaDescription: 1024,
    galleryItems: 10,
    forumTags: 5,
    /** Total characters of Text Displays in one Components V2 message. */
    v2TextTotal: 4000,
};
/** Discord's hard limit is 2000 characters; stay a little below it. */
exports.DISCORD_CHUNK = 1900;
const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
/** Where to cut `s` so that the first part is at most `max` UTF-16 units and no surrogate pair is split. */
function safeCut(s, max) {
    if (max <= 0)
        return 0;
    return isHighSurrogate(s.charCodeAt(max - 1)) ? max - 1 : max;
}
/**
 * Shorten `text` to at most `max` characters (UTF-16 units, as Discord counts),
 * ending with an ellipsis when it was cut. Never splits an emoji's surrogate pair.
 */
function clip(text, max, opts = {}) {
    if (!Number.isInteger(max) || max < 0)
        throw new RangeError('max must be a non-negative integer');
    if (text.length <= max)
        return text;
    const ellipsis = (opts.ellipsis ?? '…').slice(0, max);
    return text.slice(0, safeCut(text, max - ellipsis.length)) + ellipsis;
}
/** Cut an overlong line into pieces of at most `limit`. */
function cutLine(line, limit, wordBreak) {
    const out = [];
    let rest = line;
    while (rest.length > limit) {
        let cut = safeCut(rest, limit);
        if (wordBreak) {
            const space = rest.lastIndexOf(' ', cut - 1);
            if (space >= Math.floor(limit / 2))
                cut = space + 1;
        }
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
    }
    out.push(rest);
    return out;
}
function splitPlain(text, limit, wordBreak) {
    const chunks = [];
    let current = '';
    let has = false; // current holds at least one line (it may be the empty string)
    for (const rawLine of text.split('\n')) {
        const pieces = rawLine.length > limit ? cutLine(rawLine, limit, wordBreak) : [rawLine];
        for (const line of pieces) {
            if (!has) {
                current = line;
                has = true;
            }
            else if (current.length + 1 + line.length <= limit) {
                current += '\n' + line;
            }
            else {
                chunks.push(current);
                current = line;
            }
        }
    }
    chunks.push(current);
    // Discord refuses empty or blank messages: drop blank pieces (keep one piece for blank input).
    const nonBlank = chunks.filter(c => c.trim() !== '');
    return nonBlank.length > 0 ? nonBlank : [text.slice(0, safeCut(text, limit))];
}
const FENCE = /^\s*```(\S*)/;
/**
 * Split text into pieces of at most `limit` characters, at line breaks where possible.
 * A line longer than the limit is cut inside the line (never inside a surrogate pair).
 * Always returns at least one piece.
 *
 * `splitForDiscord(text)`, `splitForDiscord(text, 1000)` or `splitForDiscord(text, { fences: true })`.
 */
function splitForDiscord(text, opts = {}) {
    const o = typeof opts === 'number' ? { limit: opts } : opts;
    const limit = o.limit ?? exports.DISCORD_CHUNK;
    if (!Number.isInteger(limit) || limit < 1)
        throw new RangeError('limit must be a positive integer');
    if (!o.fences)
        return splitPlain(text, limit, o.wordBreak ?? false);
    // Reserve room for "```" + language (up to 15) + "\n" at the start and "\n```" at the end of a piece.
    const reserve = 3 + 15 + 1 + 4;
    if (limit <= reserve + 10)
        return splitPlain(text, limit, o.wordBreak ?? false);
    const pieces = splitPlain(text, limit - reserve, o.wordBreak ?? false);
    const out = [];
    let openLang = null; // language of the code block left open by the previous piece
    for (const piece of pieces) {
        let body = openLang !== null ? '```' + openLang + '\n' + piece : piece;
        let lang = openLang;
        for (const line of piece.split('\n')) {
            const m = FENCE.exec(line);
            if (m)
                lang = lang === null ? (m[1] ?? '').slice(0, 15) : null;
        }
        if (lang !== null)
            body += '\n```';
        openLang = lang;
        out.push(body);
    }
    return out;
}
