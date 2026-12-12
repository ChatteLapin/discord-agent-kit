import { type HttpGet } from "./http.js";
import type { MessageRecord } from "./text.js";
export interface Writer {
    write(s: string): unknown;
}
/**
 * os.path.realpath(path, strict=False): resolves symlinks component by component (so ".." after a
 * symlink is applied to the link target) and tolerates components that do not exist yet.
 */
export declare function realpath(p: string): string;
/** Check that the save directory stays out of git (unless ignored), then create it (700). */
export declare function checkSaveDir(path: string): string;
/** The saved file extension for an image attachment, or null when it is not an allowed image. */
export declare function imageExt(a: Record<string, unknown>): string | null;
/**
 * Save the image attachments of the selected messages and add "images" (saved paths) to their
 * records. Returns the number of images saved. The bot token is never sent to the CDN and the
 * (signed) URLs are never printed. Existing files with the same name are not downloaded again.
 */
export declare function saveImages(pairs: Array<[MessageRecord, unknown]>, saveDir: string, download: HttpGet, err: Writer): Promise<number>;
