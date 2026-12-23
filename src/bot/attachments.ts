/** Picking and downloading attachments with type, size, count and time limits. */

export interface AttachmentLike {
  id?: string;
  url: string;
  name?: string | null;
  size?: number | null;
  contentType?: string | null;
}

export type Accept = RegExp | ((contentType: string, attachment: AttachmentLike) => boolean);

const accepts = (accept: Accept | undefined, ct: string, a: AttachmentLike): boolean =>
  accept === undefined ? true : typeof accept === 'function' ? accept(ct, a) : accept.test(ct);

/** Images by content type. */
export const IMAGES: RegExp = /^image\/(png|jpe?g|webp|gif)$/i;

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
  rejected: Array<{ attachment: A; reason: 'type' | 'size' | 'count' }>;
}

/** Sort a message's attachments into accepted and rejected ones (with the reason), before downloading. */
export function pickAttachments<A extends AttachmentLike>(
  source: { attachments: { values(): Iterable<A> } } | Iterable<A>,
  opts: PickOptions = {},
): Picked<A> {
  const list: Iterable<A> = Symbol.iterator in Object(source) && !('attachments' in Object(source))
    ? (source as Iterable<A>)
    : (source as { attachments: { values(): Iterable<A> } }).attachments.values();
  const out: Picked<A> = { accepted: [], rejected: [] };
  for (const a of list) {
    const ct = mediaType(a.contentType);
    if (!accepts(opts.accept, ct, a)) out.rejected.push({ attachment: a, reason: 'type' });
    else if (opts.maxBytes !== undefined && typeof a.size === 'number' && a.size > opts.maxBytes) out.rejected.push({ attachment: a, reason: 'size' });
    else if (opts.max !== undefined && out.accepted.length >= opts.max) out.rejected.push({ attachment: a, reason: 'count' });
    else out.accepted.push(a);
  }
  return out;
}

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

export type DownloadResult =
  | {
      ok: true;
      data: Buffer;
      /** Lower-case media type without parameters, e.g. "text/csv". */
      contentType: string;
      /** The Content-Type header as sent (with parameters such as charset), or the attachment's when there was none. */
      rawContentType: string;
    }
  | { ok: false; reason: 'unsupported'; contentType: string }
  | { ok: false; reason: 'http'; status: number }
  | { ok: false; reason: 'network'; error: string }
  | { ok: false; reason: 'host' | 'too_large' | 'timeout' };

/** "text/csv; charset=utf-8" → "text/csv". */
export function mediaType(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase();
}

/** Discord's attachment hosts. */
export const DISCORD_CDN_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'] as const;

/**
 * Download an attachment with limits. Never throws. The size is checked before downloading (when known),
 * against Content-Length, and while reading, so an oversized file is never held in memory.
 * Redirects are not followed.
 */
export async function downloadAttachment(att: AttachmentLike | string, opts: DownloadOptions): Promise<DownloadResult> {
  const a: AttachmentLike = typeof att === 'string' ? { url: att } : att;
  const hosts = opts.hosts === undefined ? DISCORD_CDN_HOSTS : opts.hosts;
  const allowed = (u: string): URL | null => {
    try {
      const url = new URL(u);
      return url.protocol === 'https:' && (hosts === null || hosts.includes(url.hostname)) ? url : null;
    } catch {
      return null;
    }
  };
  const first = allowed(a.url);
  if (!first) return { ok: false, reason: 'host' };
  let url: URL = first;
  if (typeof a.size === 'number' && a.size > opts.maxBytes) return { ok: false, reason: 'too_large' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  try {
    let res = await (opts.fetch ?? fetch)(url, { redirect: 'manual', signal: controller.signal });
    for (let hop = 0; res.status >= 300 && res.status < 400 && hop < (opts.followRedirects ?? 0); hop++) {
      const next = res.headers.get('location');
      const target: URL | null = next ? allowed(new URL(next, url).toString()) : null;
      if (!target) return { ok: false, reason: 'host' };
      url = target;
      res = await (opts.fetch ?? fetch)(url, { redirect: 'manual', signal: controller.signal });
    }
    if (!res.ok) return { ok: false, reason: 'http', status: res.status };
    const raw = res.headers.get('content-type') || a.contentType || '';
    const ct = mediaType(raw);
    if (!accepts(opts.accept, ct, a)) return { ok: false, reason: 'unsupported', contentType: ct };
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > opts.maxBytes) return { ok: false, reason: 'too_large' };
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
    }
    return { ok: true, data: Buffer.concat(chunks), contentType: ct, rawContentType: raw };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network', error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
    controller.abort(); // lets go of a body that was not read (refused type, HTTP error, redirect)
  }
}

/** A failed download, or an attachment rejected by pickAttachments. */
export type AttachmentFailure =
  | Exclude<DownloadResult, { ok: true }>
  | { reason: 'type' | 'size' | 'count' };

/** A short English description of why an attachment was not downloaded or was rejected, for logs. */
export function describeDownloadFailure(failure: AttachmentFailure): string {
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
