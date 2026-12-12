/**
 * A small Discord REST client on top of fetch: no gateway connection, no discord.js, no dependencies.
 * For bots and services that only send (notifications, webhooks, HTTP interactions).
 */
export declare const DISCORD_API = "https://discord.com/api/v10";
type FetchLike = (url: string, init: {
    method: string;
    headers: Record<string, string>;
    body?: string | FormData;
    signal?: AbortSignal;
}) => Promise<{
    status: number;
    headers: {
        get(name: string): string | null;
    };
    text(): Promise<string>;
}>;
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
export declare class DiscordHTTPError extends Error {
    readonly status: number;
    readonly code?: number;
    readonly method: string;
    /** Request URL with webhook and interaction tokens removed. */
    readonly url: string;
    /** Discord's response body (JSON when it was JSON). */
    readonly body: unknown;
    /** Set when the request failed on a rate limit longer than maxWaitMs. */
    readonly retryAfterMs?: number;
    constructor(init: {
        status: number;
        method: string;
        url: string;
        body: unknown;
        retryAfterMs?: number;
    });
}
export interface DiscordRest {
    request<T = unknown>(method: string, path: string, opts?: RequestOptions): Promise<T>;
    get<T = unknown>(path: string, opts?: RequestOptions): Promise<T>;
    post<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
    patch<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
    put<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
    delete<T = unknown>(path: string, opts?: RequestOptions): Promise<T>;
}
/**
 * Create a REST client. Rate limits (429) are waited out when short (up to maxWaitMs); 5xx and network
 * errors are retried with a short backoff for idempotent methods only (see `retryUnsafe`), and failures throw DiscordHTTPError with tokens removed from
 * the URL. The token never appears in errors.
 */
export declare function createDiscordRest(options?: RestOptions): DiscordRest;
export {};
