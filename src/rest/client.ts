/**
 * A small Discord REST client on top of fetch: no gateway connection, no discord.js, no dependencies.
 * For bots and services that only send (notifications, webhooks, HTTP interactions).
 */

import { redactDiscordUrl } from '../bot/errors.js';

export const DISCORD_API = 'https://discord.com/api/v10';

type FetchLike = (url: string, init: {
  method: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal;
}) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export interface RestOptions {
  /** Bot token (without the "Bot " prefix). Leave out for webhook and interaction-token routes only. */
  token?: string;
  /** Default https://discord.com/api/v10. */
  apiBase?: string;
  /** Per-request timeout. Default 15000. */
  timeoutMs?: number;
  /** Retries after a 429, a 5xx or a network error. Default 2. */
  maxRetries?: number;
  /** Do not wait longer than this for a rate limit; fail instead. Default 10000. */
  maxWaitMs?: number;
  userAgent?: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

export interface RequestOptions {
  /** JSON body (sent as application/json), unless files are given. */
  body?: unknown;
  /** Files to upload; the body then goes in the "payload_json" part. */
  files?: RestFile[];
  query?: Record<string, string | number | boolean | undefined>;
  /** Audit log reason (X-Audit-Log-Reason). */
  reason?: string;
  /** Send the bot token. Default true when a token was given. Set false for webhook / interaction routes. */
  auth?: boolean;
  /**
   * Also retry this request after a network error, a timeout or a 5xx. Default: only for GET, HEAD, PUT
   * and DELETE. A POST or PATCH may have reached Discord before the failure, so retrying it can post a
   * duplicate message; 429s are always retried (Discord did not process the request).
   */
  retryUnsafe?: boolean;
}

export interface RestFile {
  name: string;
  data: Uint8Array | Blob;
  contentType?: string;
  description?: string;
}

/** A failed Discord HTTP request. `code` is Discord's JSON error code, so `discordErrorCode()` works on it. */
export class DiscordHTTPError extends Error {
  readonly status: number;
  readonly code?: number;
  readonly method: string;
  /** Request URL with webhook and interaction tokens removed. */
  readonly url: string;
  /** Discord's response body (JSON when it was JSON). */
  readonly body: unknown;
  /** Set when the request failed on a rate limit longer than maxWaitMs. */
  readonly retryAfterMs?: number;

  constructor(init: { status: number; method: string; url: string; body: unknown; retryAfterMs?: number }) {
    const b = init.body as { code?: unknown; message?: unknown } | null;
    const detail = b && typeof b === 'object' && typeof b.message === 'string' ? `: ${b.message}` : '';
    const url = redactDiscordUrl(init.url);
    super(init.status === 0 ? `${init.method} ${url} failed${detail}` : `${init.method} ${url} returned ${init.status}${detail}`);
    this.name = 'DiscordHTTPError';
    this.status = init.status;
    if (b && typeof b === 'object' && typeof b.code === 'number') this.code = b.code;
    this.method = init.method;
    this.url = url;
    this.body = init.body;
    if (init.retryAfterMs !== undefined) this.retryAfterMs = init.retryAfterMs;
  }
}

export interface DiscordRest {
  request<T = unknown>(method: string, path: string, opts?: RequestOptions): Promise<T>;
  get<T = unknown>(path: string, opts?: RequestOptions): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  delete<T = unknown>(path: string, opts?: RequestOptions): Promise<T>;
}

function parse(text: string): unknown {
  if (text === '') return null;
  try { return JSON.parse(text); } catch { return text; }
}

function waitMs(body: unknown, header: string | null): number | null {
  const v = (body as { retry_after?: unknown } | null)?.retry_after;
  if (typeof v === 'number' && v >= 0) return Math.ceil(v * 1000);
  const h = header === null ? NaN : Number(header);
  return Number.isFinite(h) && h >= 0 ? Math.ceil(h * 1000) : null;
}

function encode(opts: RequestOptions): { body?: string | FormData; contentType?: string } {
  if (opts.files?.length) {
    const form = new FormData();
    const payload = { ...(opts.body as object | undefined),
      attachments: opts.files.map((f, id) => ({ id, filename: f.name, ...(f.description ? { description: f.description } : {}) })) };
    form.append('payload_json', JSON.stringify(payload));
    opts.files.forEach((f, i) => {
      const blob = f.data instanceof Blob ? f.data
        : new Blob([f.data as Uint8Array<ArrayBuffer>], f.contentType ? { type: f.contentType } : {});
      form.append(`files[${i}]`, blob, f.name);
    });
    return { body: form };
  }
  if (opts.body === undefined) return {};
  return { body: JSON.stringify(opts.body), contentType: 'application/json' };
}

/**
 * Create a REST client. Rate limits (429) are waited out when short (up to maxWaitMs); 5xx and network
 * errors are retried with a short backoff for idempotent methods only (see `retryUnsafe`), and failures throw DiscordHTTPError with tokens removed from
 * the URL. The token never appears in errors.
 */
export function createDiscordRest(options: RestOptions = {}): DiscordRest {
  const base = (options.apiBase ?? DISCORD_API).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15000;
  const maxRetries = options.maxRetries ?? 2;
  const maxWaitMs = options.maxWaitMs ?? 10000;
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const userAgent = options.userAgent ?? 'DiscordBot (https://github.com/ChatteLapin/discord-agent-kit, 0.3)';

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    let url = /^https:\/\//.test(path) ? path : base + (path.startsWith('/') ? path : '/' + path);
    if (opts.query) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query)) if (v !== undefined) q.set(k, String(v));
      const s = q.toString();
      if (s) url += (url.includes('?') ? '&' : '?') + s;
    }
    const headers: Record<string, string> = { 'User-Agent': userAgent };
    // The bot token only ever goes to the API base (an absolute URL elsewhere is sent without it).
    const toApi = url === base || url.startsWith(base + '/') || url.startsWith(base + '?');
    if ((opts.auth ?? true) && options.token && toApi) headers.Authorization = `Bot ${options.token}`;
    const retryable = opts.retryUnsafe ?? ['GET', 'HEAD', 'PUT', 'DELETE'].includes(method.toUpperCase());
    if (opts.reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(opts.reason);
    const { body, contentType } = encode(opts);
    if (contentType) headers['Content-Type'] = contentType;

    for (let attempt = 0; ; attempt++) {
      let res: Awaited<ReturnType<FetchLike>>;
      let raw: string;
      try {
        res = await doFetch(url, { method, headers, ...(body !== undefined ? { body } : {}), signal: AbortSignal.timeout(timeoutMs) });
        raw = await res.text(); // may fail too: the connection can break after the headers
      } catch (err) {
        if (retryable && attempt < maxRetries) { await sleep(250 * 2 ** attempt); continue; }
        const timeout = (err as { name?: string })?.name === 'TimeoutError';
        throw new DiscordHTTPError({ status: 0, method, url, body: { message: timeout ? 'timed out' : 'network error' } });
      }
      const data = parse(raw);
      if (res.status === 429) {
        const wait = waitMs(data, res.headers.get('retry-after'));
        if (attempt < maxRetries && wait !== null && wait <= maxWaitMs) { await sleep(wait); continue; }
        throw new DiscordHTTPError({ status: 429, method, url, body: data, ...(wait !== null ? { retryAfterMs: wait } : {}) });
      }
      if (res.status >= 500 && retryable && attempt < maxRetries) { await sleep(250 * 2 ** attempt); continue; }
      if (res.status >= 400) throw new DiscordHTTPError({ status: res.status, method, url, body: data });
      return data as T;
    }
  }

  return {
    request,
    get: (p, o) => request('GET', p, o),
    post: (p, b, o) => request('POST', p, { ...o, body: b }),
    patch: (p, b, o) => request('PATCH', p, { ...o, body: b }),
    put: (p, b, o) => request('PUT', p, { ...o, body: b }),
    delete: (p, o) => request('DELETE', p, o),
  };
}
