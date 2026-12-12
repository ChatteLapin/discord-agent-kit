/** Process lifecycle for a bot: log errors instead of crashing, and log out cleanly on shutdown. */
/**
 * Listen for client errors (an unhandled 'error' event would crash the process),
 * and destroy the client on SIGINT/SIGTERM so the gateway session closes cleanly.
 * Returns a function that removes the process listeners.
 */
export function installLifecycle(client, opts = {}) {
    const log = opts.log ?? ((m, e) => console.error(m, e));
    client.on('error', err => log('discord client error', err, 'client-error'));
    client.on('shardError', err => log('discord shard error', err, 'shard-error'));
    const onRejection = (reason) => log('unhandled rejection', reason, 'unhandled-rejection');
    if (opts.catchUnhandledRejections ?? true)
        process.on('unhandledRejection', onRejection);
    let stopping = false;
    const onSignal = async (signal) => {
        if (stopping)
            return;
        stopping = true;
        try {
            await opts.onShutdown?.();
        }
        catch (err) {
            log(`shutdown hook failed (${signal})`, err, 'shutdown-hook-failed');
        }
        try {
            await client.destroy();
        }
        catch (err) {
            log('client.destroy failed', err, 'destroy-failed');
        }
        if (opts.exit ?? true)
            process.exit(0);
    };
    const signals = opts.signals ?? ['SIGINT', 'SIGTERM'];
    for (const s of signals)
        process.on(s, onSignal);
    return () => {
        process.off('unhandledRejection', onRejection);
        for (const s of signals)
            process.off(s, onSignal);
    };
}
