/**
 * A picture of a Discord message before it is sent: no token, no login, nothing sent anywhere.
 * The look is close to Discord's, not the same: do not rely on where a line wraps.
 */

import { captureHtml } from './chromium.js';
import { renderMessages, type MessageInfo, type RenderOptions, type ShotMessage } from './render.js';

export { ShotError, findChromium, type ShotErrorCode } from './chromium.js';
export { markdownToHtml, type MarkdownOptions } from './markdown.js';
export { renderMessages, type MessageInfo, type Rendered, type RenderOptions, type ShotMessage } from './render.js';

export interface ShotOptions extends RenderOptions {
  /** Width in CSS pixels, 320–2000. Default 720; 390 is about a phone. */
  width?: number;
  /** Pixels per CSS pixel, 1–3. Default 2. Lowered for a very tall picture. */
  scale?: number;
  /** Path of Chromium or Chrome. Default: `findChromium()`. */
  chromium?: string;
  /** Give up after this long, 1–600000. Default 30000. */
  timeoutMs?: number;
  /** Start the browser with --no-sandbox (some containers need it). Default false. */
  noSandbox?: boolean;
  /** Stop early: the browser and its files are removed, and the call throws `ShotError`. */
  signal?: AbortSignal;
}

export interface Shot {
  png: Buffer;
  /** Size in CSS pixels. The PNG is `scale` times as large. */
  width: number;
  height: number;
  scale: number;
  messages: MessageInfo[];
  problems: string[];
}

function inRange(name: string, value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} must be between ${min} and ${max}`);
  return value;
}

/**
 * Draw a message (or several sent in a row) and take a picture of it.
 *
 * `const { png, problems } = await shootMessage({ embeds: [embed], components: [row] })`
 *
 * Throws `ShotError` when there is no browser, it fails, or it takes too long.
 */
export async function shootMessage(message: ShotMessage | ShotMessage[], opts: ShotOptions = {}): Promise<Shot> {
  const width = Math.round(inRange('width', opts.width ?? 720, 320, 2000));
  const scale = inRange('scale', opts.scale ?? 2, 1, 3);
  const timeoutMs = inRange('timeoutMs', opts.timeoutMs ?? 30_000, 1, 600_000);
  const { html, messages, problems } = renderMessages(message, opts);
  const { png, ...size } = await captureHtml(html, {
    width, scale, timeoutMs, chromium: opts.chromium, noSandbox: opts.noSandbox, signal: opts.signal,
  });
  return { png, width, ...size, messages, problems };
}
