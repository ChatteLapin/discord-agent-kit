/**
 * A picture of a Discord message before it is sent: no token, no login, nothing sent anywhere.
 * The look is close to Discord's, not the same: do not rely on where a line wraps.
 */
import { captureHtml } from './chromium.js';
import { renderMessages } from './render.js';
export { ShotError, findChromium } from './chromium.js';
export { markdownToHtml } from './markdown.js';
export { renderMessages } from './render.js';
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
export async function shootMessage(message, opts = {}) {
    const width = Math.round(inRange('width', opts.width ?? 720, 320, 2000));
    const scale = inRange('scale', opts.scale ?? 2, 1, 3);
    const timeoutMs = inRange('timeoutMs', opts.timeoutMs ?? 30_000, 1, 600_000);
    const { html, messages, problems } = renderMessages(message, opts);
    const { png, ...size } = await captureHtml(html, {
        width, scale, timeoutMs, chromium: opts.chromium, noSandbox: opts.noSandbox, signal: opts.signal,
    });
    return { png, width, ...size, messages, problems };
}
