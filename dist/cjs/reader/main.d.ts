import { type HttpGet, type Sleep } from "./http.js";
import { type Writer } from "./images.js";
export interface MainOptions {
    /** Discord REST transport (default: fetch). */
    http?: HttpGet;
    /** CDN transport for --save-images (default: fetch with manual, CDN-only redirects). */
    download?: HttpGet;
    sleep?: Sleep;
    now?: Date;
    /** Base token file (default: $DISCORD_READ_TOKEN_FILE or ~/.config/discord-read/token). */
    tokenFile?: string;
    /** Config file (default: $DISCORD_READ_CONFIG or ~/.config/discord-read/channels.json). */
    configFile?: string;
    out?: Writer;
    err?: Writer;
}
/** Run discord-read. Returns the exit code; never throws. */
export declare function main(argv: string[], opts?: MainOptions): Promise<number>;
