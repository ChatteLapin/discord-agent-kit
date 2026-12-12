interface ClientLike {
    on(event: 'error' | 'shardError' | 'warn', listener: (...args: unknown[]) => void): unknown;
    destroy(): Promise<void> | void;
}
export type LifecycleEvent = 'client-error' | 'shard-error' | 'unhandled-rejection' | 'shutdown-hook-failed' | 'destroy-failed';
export interface LifecycleOptions {
    /**
     * Where errors go. `kind` tells the cases apart without parsing the message. `err` is the raw error: pass it
     * through describeDiscordError() before logging if it may hold a URL with a token.
     * Default: console.error with describeDiscordError (tokens removed).
     */
    log?: (message: string, err: unknown, kind: LifecycleEvent) => void;
    /** Signals that shut the bot down. Default SIGINT and SIGTERM. */
    signals?: NodeJS.Signals[];
    /** Run before the client is destroyed (flush queues, say). */
    onShutdown?: () => Promise<void> | void;
    /** Give up waiting for onShutdown and destroy() after this long, in ms. Default 10000. */
    shutdownTimeoutMs?: number;
    /** Exit the process after shutting down. Default true. A second signal while shutting down exits at once (code 1). */
    exit?: boolean;
    /** Also log unhandled promise rejections instead of letting Node exit. Default true. */
    catchUnhandledRejections?: boolean;
}
/**
 * Listen for client errors (an unhandled 'error' event would crash the process),
 * and destroy the client on SIGINT/SIGTERM so the gateway session closes cleanly.
 * Returns a function that removes the process listeners.
 */
export declare function installLifecycle(client: ClientLike, opts?: LifecycleOptions): () => void;
export {};
