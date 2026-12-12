/** Every request the reader makes. The method is always GET (no other method is representable). */
export interface HttpRequest {
    method: "GET";
    url: string;
    headers: Record<string, string>;
}
export interface HttpResponse {
    status: number;
    headers: Record<string, string>;
    body: Uint8Array;
}
export type HttpGet = (req: HttpRequest) => Promise<HttpResponse> | HttpResponse;
export type Sleep = (seconds: number) => unknown;
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
/** Default Discord REST transport (fetch). Redirects are not followed. */
export declare function fetchGet(req: HttpRequest, fetchImpl?: FetchLike): Promise<HttpResponse>;
/** Seconds to wait from a 429 response: JSON "retry_after", else the Retry-After header. */
export declare function retryAfter(headers: Record<string, string>, body: Uint8Array): number | null;
/** GET API + path with the bot token. 429 is retried once when the wait is short. */
export declare function apiGet(path: string, token: string, http: HttpGet, sleep: Sleep): Promise<unknown>;
/** True when url is https on a Discord CDN host (parsed the way fetch parses it). */
export declare function isCdnUrl(url: string): boolean;
/** The attachment's URL when it is a Discord CDN URL, else null. */
export declare function cdnUrl(a: unknown): string | null;
/**
 * Download one image from the CDN. Reads at most MAX_IMAGE_BYTES + 1 bytes. Redirects are followed
 * manually and only to CDN hosts; any other redirect is returned as its 3xx status.
 */
export declare function fetchImage(req: HttpRequest, fetchImpl?: FetchLike): Promise<HttpResponse>;
