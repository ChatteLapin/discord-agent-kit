"use strict";
/** Picking and downloading attachments with type, size, count and time limits. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DISCORD_CDN_HOSTS = exports.IMAGES = void 0;
exports.pickAttachments = pickAttachments;
exports.mediaType = mediaType;
exports.downloadAttachment = downloadAttachment;
exports.describeDownloadFailure = describeDownloadFailure;
const accepts = (accept, ct, a) => accept === undefined ? true : typeof accept === 'function' ? accept(ct, a) : accept.test(ct);
/** Images by content type. */
exports.IMAGES = /^image\/(png|jpe?g|webp|gif)$/i;
/** Sort a message's attachments into accepted and rejected ones (with the reason), before downloading. */
function pickAttachments(source, opts = {}) {
    const list = Symbol.iterator in Object(source) && !('attachments' in Object(source))
        ? source
        : source.attachments.values();
    const out = { accepted: [], rejected: [] };
    for (const a of list) {
        const ct = mediaType(a.contentType);
        if (!accepts(opts.accept, ct, a))
            out.rejected.push({ attachment: a, reason: 'type' });
        else if (opts.maxBytes !== undefined && typeof a.size === 'number' && a.size > opts.maxBytes)
            out.rejected.push({ attachment: a, reason: 'size' });
        else if (opts.max !== undefined && out.accepted.length >= opts.max)
            out.rejected.push({ attachment: a, reason: 'count' });
        else
            out.accepted.push(a);
    }
    return out;
}
/** "text/csv; charset=utf-8" → "text/csv". */
function mediaType(contentType) {
    return (contentType ?? '').split(';')[0].trim().toLowerCase();
}
/** Discord's attachment hosts. */
exports.DISCORD_CDN_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'];
/**
 * Download an attachment with limits. Never throws. The size is checked before downloading (when known),
 * against Content-Length, and while reading, so an oversized file is never held in memory.
 * Redirects are not followed.
 */
async function downloadAttachment(att, opts) {
    const a = typeof att === 'string' ? { url: att } : att;
    const hosts = opts.hosts === undefined ? exports.DISCORD_CDN_HOSTS : opts.hosts;
    const allowed = (u) => {
        try {
            const url = new URL(u);
            return url.protocol === 'https:' && (hosts === null || hosts.includes(url.hostname)) ? url : null;
        }
        catch {
            return null;
        }
    };
    const first = allowed(a.url);
    if (!first)
        return { ok: false, reason: 'host' };
    let url = first;
    if (typeof a.size === 'number' && a.size > opts.maxBytes)
        return { ok: false, reason: 'too_large' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
    try {
        let res = await (opts.fetch ?? fetch)(url, { redirect: 'manual', signal: controller.signal });
        for (let hop = 0; res.status >= 300 && res.status < 400 && hop < (opts.followRedirects ?? 0); hop++) {
            const next = res.headers.get('location');
            const target = next ? allowed(new URL(next, url).toString()) : null;
            if (!target)
                return { ok: false, reason: 'host' };
            url = target;
            res = await (opts.fetch ?? fetch)(url, { redirect: 'manual', signal: controller.signal });
        }
        if (!res.ok)
            return { ok: false, reason: 'http', status: res.status };
        const raw = res.headers.get('content-type') || a.contentType || '';
        const ct = mediaType(raw);
        if (!accepts(opts.accept, ct, a))
            return { ok: false, reason: 'unsupported', contentType: ct };
        const declared = Number(res.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > opts.maxBytes)
            return { ok: false, reason: 'too_large' };
        const chunks = [];
        let total = 0;
        if (res.body) {
            const reader = res.body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                total += value.byteLength;
                if (total > opts.maxBytes) {
                    await reader.cancel().catch(() => undefined);
                    return { ok: false, reason: 'too_large' };
                }
                chunks.push(value);
            }
        }
        return { ok: true, data: Buffer.concat(chunks), contentType: ct, rawContentType: raw };
    }
    catch (err) {
        if (controller.signal.aborted)
            return { ok: false, reason: 'timeout' };
        return { ok: false, reason: 'network', error: err instanceof Error ? err.message : String(err) };
    }
    finally {
        clearTimeout(timer);
        controller.abort(); // lets go of a body that was not read (refused type, HTTP error, redirect)
    }
}
/** A short English description of why an attachment was not downloaded or was rejected, for logs. */
function describeDownloadFailure(failure) {
    switch (failure.reason) {
        case 'unsupported':
            return `unsupported type ${failure.contentType || '(none)'}`;
        case 'http':
            return `HTTP ${failure.status}`;
        case 'network':
            return `network error: ${failure.error}`;
        case 'host':
            return 'host not allowed';
        case 'too_large':
        case 'size':
            return 'larger than the size limit';
        case 'timeout':
            return 'timed out';
        case 'type':
            return 'type not accepted';
        case 'count':
            return 'too many attachments';
        default:
            return 'unknown failure';
    }
}
