"use strict";
/**
 * A picture of a Discord message before it is sent: no token, no login, nothing sent anywhere.
 * The look is close to Discord's, not the same: do not rely on where a line wraps.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderMessages = exports.markdownToHtml = exports.findChromium = exports.ShotError = void 0;
exports.shootMessage = shootMessage;
const chromium_js_1 = require("./chromium.js");
const render_js_1 = require("./render.js");
var chromium_js_2 = require("./chromium.js");
Object.defineProperty(exports, "ShotError", { enumerable: true, get: function () { return chromium_js_2.ShotError; } });
Object.defineProperty(exports, "findChromium", { enumerable: true, get: function () { return chromium_js_2.findChromium; } });
var markdown_js_1 = require("./markdown.js");
Object.defineProperty(exports, "markdownToHtml", { enumerable: true, get: function () { return markdown_js_1.markdownToHtml; } });
var render_js_2 = require("./render.js");
Object.defineProperty(exports, "renderMessages", { enumerable: true, get: function () { return render_js_2.renderMessages; } });
function inRange(name, value, min, max) {
    if (!Number.isFinite(value) || value < min || value > max)
        throw new RangeError(`${name} must be between ${min} and ${max}`);
    return value;
}
/**
 * Draw a message (or several sent in a row) and take a picture of it.
 *
 * `const { png, problems } = await shootMessage({ embeds: [embed], components: [row] })`
 *
 * Throws `ShotError` when there is no browser, it fails, or it takes too long.
 */
async function shootMessage(message, opts = {}) {
    const width = Math.round(inRange('width', opts.width ?? 720, 320, 2000));
    const scale = inRange('scale', opts.scale ?? 2, 1, 3);
    const timeoutMs = inRange('timeoutMs', opts.timeoutMs ?? 30_000, 1, 600_000);
    const { html, messages, problems } = (0, render_js_1.renderMessages)(message, opts);
    const { png, ...size } = await (0, chromium_js_1.captureHtml)(html, {
        width, scale, timeoutMs, chromium: opts.chromium, noSandbox: opts.noSandbox, signal: opts.signal,
    });
    return { png, width, ...size, messages, problems };
}
