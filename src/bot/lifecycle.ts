/** Process lifecycle for a bot: log errors instead of crashing, and log out cleanly on shutdown. */

interface ClientLike {
  on(event: 'error' | 'shardError' | 'warn', listener: (...args: unknown[]) => void): unknown;
  destroy(): Promise<void> | void;
}

export interface LifecycleOptions {
  /** Where errors go. Default console.error. */
  log?: (message: string, err?: unknown) => void;
  /** Signals that shut the bot down. Default SIGINT and SIGTERM. */
  signals?: NodeJS.Signals[];
  /** Run before the client is destroyed (flush queues, say). */
  onShutdown?: () => Promise<void> | void;
  /** Exit the process after shutting down. Default true. */
  exit?: boolean;
  /** Also log unhandled promise rejections instead of letting Node exit. Default true. */
  catchUnhandledRejections?: boolean;
}

/**
 * Listen for client errors (an unhandled 'error' event would crash the process),
 * and destroy the client on SIGINT/SIGTERM so the gateway session closes cleanly.
 * Returns a function that removes the process listeners.
 */
export function installLifecycle(client: ClientLike, opts: LifecycleOptions = {}): () => void {
  const log = opts.log ?? ((m: string, e?: unknown) => console.error(m, e ?? ''));
  client.on('error', err => log('discord client error', err));
  client.on('shardError', err => log('discord shard error', err));
  const onRejection = (reason: unknown) => log('unhandled rejection', reason);
  if (opts.catchUnhandledRejections ?? true) process.on('unhandledRejection', onRejection);

  let stopping = false;
  const onSignal = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    try {
      await opts.onShutdown?.();
    } catch (err) {
      log(`shutdown hook failed (${signal})`, err);
    }
    try {
      await client.destroy();
    } catch (err) {
      log('client.destroy failed', err);
    }
    if (opts.exit ?? true) process.exit(0);
  };
  const signals = opts.signals ?? ['SIGINT', 'SIGTERM'];
  for (const s of signals) process.on(s, onSignal);
  return () => {
    process.off('unhandledRejection', onRejection);
    for (const s of signals) process.off(s, onSignal);
  };
}
