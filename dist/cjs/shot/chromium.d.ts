/** One screenshot with an installed Chromium, driven over a pipe. No npm package, no open port. */
export type ShotErrorCode = 'NO_CHROMIUM' | 'TIMEOUT' | 'FAILED';
export declare class ShotError extends Error {
    readonly code: ShotErrorCode;
    constructor(code: ShotErrorCode, message: string);
}
/**
 * Where Chromium (or Chrome) is: `$DISCORD_SHOT_CHROMIUM`, then a browser downloaded by Playwright, then `PATH`,
 * then the usual place on macOS. null when there is none.
 */
export declare function findChromium(env?: NodeJS.ProcessEnv): string | null;
export interface CaptureOptions {
    /** Width of the page in CSS pixels. */
    width: number;
    /** Pixels per CSS pixel. Lowered for a very tall page, which Chromium could not draw otherwise. */
    scale: number;
    /** Path of the browser. Default: `findChromium()`. */
    chromium?: string;
    /** Give up after this long, in ms. */
    timeoutMs: number;
    /** Start the browser with --no-sandbox (some containers need it). */
    noSandbox?: boolean;
    /** Stop early: the browser and its files are removed, and the call throws. */
    signal?: AbortSignal;
}
export interface Capture {
    png: Buffer;
    /** Height of the page in CSS pixels. */
    height: number;
    scale: number;
}
/**
 * Draw an HTML page and return the picture of all of it. The page runs no scripts and the browser reaches no
 * network. The browser and its temporary profile are gone when this returns, also after a failure.
 */
export declare function captureHtml(html: string, opts: CaptureOptions): Promise<Capture>;
