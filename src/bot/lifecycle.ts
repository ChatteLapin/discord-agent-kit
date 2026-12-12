/** Process lifecycle for a bot: log errors instead of crashing, and log out cleanly on shutdown. */

interface ClientLike {
  on(event: 'error' | 'shardError' | 'warn', listener: (...args: unknown[]) => void): unknown;
  destroy(): Promise<void> | void;
}

export type LifecycleEvent = 'client-error' | 'shard-error' | 'unhandled-rejection' | 'shutdown-hook-failed' | 'destroy-failed';

export interface LifecycleOptions {
  /** Where errors go. Default console.error. `kind` tells the cases apart without parsing the message. */
  log?: (message: string, err: unknown, kind: LifecycleEvent) => void;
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
  const log = opts.log ?? ((m: string, e: unknown) => console.error(m, e));
  client.on('error', err => log('discord client error', err, 'client-error'));
  client.on('shardError', err => log('discord shard error', err, 'shard-error'));
  const onRejection = (reason: unknown) => log('unhandled rejection', reason, 'unhandled-rejection');
  if (opts.catchUnhandledRejections ?? true) process.on('unhandledRejection', onRejection);

  let stopping = false;
  const onSignal = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    try {
      await opts.onShutdown?.();
    } catch (err) {
      log(`shutdown hook failed (${signal})`, err, 'shutdown-hook-failed');
    }
    try {
      await client.destroy();
    } catch (err) {
      log('client.destroy failed', err, 'destroy-failed');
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
