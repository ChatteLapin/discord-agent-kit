/** Picking and downloading attachments with type, size, count and time limits. */
export interface AttachmentLike {
    id?: string;
    url: string;
    name?: string | null;
    size?: number | null;
    contentType?: string | null;
}
export type Accept = RegExp | ((contentType: string, attachment: AttachmentLike) => boolean);
/** Images by content type. */
export declare const IMAGES: RegExp;
export interface PickOptions {
    /** Content types to accept. Default: all. */
    accept?: Accept;
    /** At most this many (the rest are rejected with reason "count"). */
    max?: number;
    /** At most this many bytes each (by the size Discord reports). */
    maxBytes?: number;
}
export interface Picked<A extends AttachmentLike> {
    accepted: A[];
    rejected: Array<{
        attachment: A;
        reason: 'type' | 'size' | 'count';
    }>;
}
/** Sort a message's attachments into accepted and rejected ones (with the reason), before downloading. */
export declare function pickAttachments<A extends AttachmentLike>(source: {
    attachments: {
        values(): Iterable<A>;
    };
} | Iterable<A>, opts?: PickOptions): Picked<A>;
export interface DownloadOptions {
    /** Maximum bytes; larger downloads stop early. Required, because Discord allows very large files. */
    maxBytes: number;
    /** Content types to accept (the response header wins over the attachment's). Default: all. */
    accept?: Accept;
    /** Give up after this long, in ms. Default 15000. */
    timeoutMs?: number;
    /** Only download from these hosts. Default: Discord's CDN hosts. Use null to allow any https host. */
    hosts?: readonly string[] | null;
    /** Follow up to this many redirects, each checked against `hosts` and https. Default 0 (not followed). */
    followRedirects?: number;
    /** fetch implementation, for tests. Default globalThis.fetch. */
    fetch?: typeof fetch;
}
export type DownloadResult = {
    ok: true;
    data: Buffer;
    /** Lower-case media type without parameters, e.g. "text/csv". */
    contentType: string;
    /** The Content-Type header as sent (with parameters such as charset), or the attachment's when there was none. */
    rawContentType: string;
} | {
    ok: false;
    reason: 'unsupported';
    contentType: string;
} | {
    ok: false;
    reason: 'http';
    status: number;
} | {
    ok: false;
    reason: 'network';
    error: string;
} | {
    ok: false;
    reason: 'host' | 'too_large' | 'timeout';
};
/** "text/csv; charset=utf-8" → "text/csv". */
export declare function mediaType(contentType: string | null | undefined): string;
/** Discord's attachment hosts. */
export declare const DISCORD_CDN_HOSTS: readonly ["cdn.discordapp.com", "media.discordapp.net"];
/**
 * Download an attachment with limits. Never throws. The size is checked before downloading (when known),
 * against Content-Length, and while reading, so an oversized file is never held in memory.
 * Redirects are not followed.
 */
export declare function downloadAttachment(att: AttachmentLike | string, opts: DownloadOptions): Promise<DownloadResult>;
/** A failed download, or an attachment rejected by pickAttachments. */
export type AttachmentFailure = Exclude<DownloadResult, {
    ok: true;
}> | {
    reason: 'type' | 'size' | 'count';
};
/** A short English description of why an attachment was not downloaded or was rejected, for logs. */
export declare function describeDownloadFailure(failure: AttachmentFailure): string;
