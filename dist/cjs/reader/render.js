"use strict";
// Output: a fenced text block with a per-run nonce, or JSON marked as untrusted.
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderText = renderText;
exports.renderJson = renderJson;
exports.renderThreadsText = renderThreadsText;
exports.renderThreadsJson = renderThreadsJson;
const py_js_1 = require("./py.js");
const time_js_1 = require("./time.js");
/** "YYYY-MM-DD HH:MM" from a record's local isoformat time. */
function shortFromIso(iso) {
    return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}
function renderText(alias, recs, omitted, now, nonce, note) {
    const lines = [
        `<discord-messages nonce="${nonce}" channel="${alias}" fetched="${(0, time_js_1.localIsoMinutesCompact)(now)}" count="${recs.length}">`,
        note,
    ];
    if (omitted) {
        lines.push(`(${omitted} older messages omitted by the size limit; narrow with --since or widen with --max-chars)`);
    }
    if (!recs.length)
        lines.push("(no matching messages)");
    for (const r of recs) {
        const body = r.text ? r.text.split("\n") : [""];
        lines.push(`[${shortFromIso(r.time)}] ${r.author}: ${body[0] ?? ""}`);
        for (const b of body.slice(1))
            lines.push("  " + b);
        for (const p of r.images ?? [])
            lines.push(`  [saved: ${p}]`);
    }
    lines.push(`</discord-messages nonce="${nonce}">`);
    return lines.join("\n") + "\n";
}
function renderJson(alias, recs, omitted, now, note) {
    return JSON.stringify({
        source: "discord", untrusted: true, note, channel: alias,
        fetched: (0, time_js_1.localIsoSeconds)(now), omitted, messages: recs,
    }, null, 2) + "\n";
}
function renderThreadsText(alias, recs, now, nonce, note) {
    const lines = [
        `<discord-messages nonce="${nonce}" channel="${alias}" kind="threads" fetched="${(0, time_js_1.localIsoMinutesCompact)(now)}" count="${recs.length}">`,
        note,
        `(Thread list. Read a thread with: discord-read ${alias} --thread <ID>)`,
    ];
    if (!recs.length)
        lines.push("(no matching threads)");
    for (const r of recs) {
        const extra = [];
        if (r.messages !== null)
            extra.push(`messages: ${(0, py_js_1.pyStr)(r.messages)}`);
        if (r.archived)
            extra.push("archived");
        const tail = extra.length ? ` (${extra.join(", ")})` : "";
        lines.push(`[${shortFromIso(r.last)}] ${r.id} "${r.name}"${tail}`);
    }
    lines.push(`</discord-messages nonce="${nonce}">`);
    return lines.join("\n") + "\n";
}
function renderThreadsJson(alias, recs, now, note) {
    return JSON.stringify({
        source: "discord", untrusted: true, note, channel: alias, kind: "threads",
        fetched: (0, time_js_1.localIsoSeconds)(now), threads: recs,
    }, null, 2) + "\n";
}
