/** Picking and downloading attachments with type, size, count and time limits. */
const accepts = (accept, ct, a) => accept === undefined ? true : typeof accept === 'function' ? accept(ct, a) : accept.test(ct);
/** Images by content type. */
export const IMAGES = /^image\/(png|jpe?g|webp|gif)$/i;
/** Sort a message's attachments into accepted and rejected ones (with the reason), before downloading. */
export function pickAttachments(source, opts = {}) {
    const list = Symbol.iterator in Object(source) && !('attachments' in Object(source))
        ? source
        : source.attachments.values();
    const out = { accepted: [], rejected: [] };
    for (const a of list) {
        const ct = (a.contentType ?? '').toLowerCase();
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
/** Discord's attachment hosts. */
export const DISCORD_CDN_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'];
/**
 * Download an attachment with limits. Never throws. The size is checked before downloading (when known),
 * against Content-Length, and while reading, so an oversized file is never held in memory.
 * Redirects are not followed.
 */
export async function downloadAttachment(att, opts) {
    const a = typeof att === 'string' ? { url: att } : att;
    const hosts = opts.hosts === undefined ? DISCORD_CDN_HOSTS : opts.hosts;
    let url;
    try {
        url = new URL(a.url);
    }
    catch {
        return { ok: false, reason: 'host' };
    }
    if (url.protocol !== 'https:' || (hosts !== null && !hosts.includes(url.hostname)))
        return { ok: false, reason: 'host' };
    if (typeof a.size === 'number' && a.size > opts.maxBytes)
        return { ok: false, reason: 'too_large' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
    try {
        const res = await (opts.fetch ?? fetch)(url, { redirect: 'manual', signal: controller.signal });
        if (!res.ok)
            return { ok: false, reason: 'http', status: res.status };
        const ct = (res.headers.get('content-type')?.split(';')[0]?.trim() || a.contentType || '').toLowerCase();
        if (!accepts(opts.accept, ct, a))
            return { ok: false, reason: 'unsupported' };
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
        return { ok: true, data: Buffer.concat(chunks), contentType: ct };
    }
    catch {
        return { ok: false, reason: controller.signal.aborted ? 'timeout' : 'network' };
    }
    finally {
        clearTimeout(timer);
    }
}
