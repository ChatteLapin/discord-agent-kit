"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.installLifecycle = installLifecycle;
/** Process lifecycle for a bot: log errors instead of crashing, and log out cleanly on shutdown. */
const errors_js_1 = require("./errors.js");
/**
 * Listen for client errors (an unhandled 'error' event would crash the process),
 * and destroy the client on SIGINT/SIGTERM so the gateway session closes cleanly.
 * Returns a function that removes the process listeners.
 */
function installLifecycle(client, opts = {}) {
    const log = opts.log ?? ((m, e) => console.error(m, (0, errors_js_1.describeDiscordError)(e)));
    client.on('error', err => log('discord client error', err, 'client-error'));
    client.on('shardError', err => log('discord shard error', err, 'shard-error'));
    const onRejection = (reason) => log('unhandled rejection', reason, 'unhandled-rejection');
    if (opts.catchUnhandledRejections ?? true)
        process.on('unhandledRejection', onRejection);
    let stopping = false;
    const timeoutMs = opts.shutdownTimeoutMs ?? 10000;
    const withTimeout = async (p) => {
        let timer;
        try {
            await Promise.race([
                Promise.resolve(p),
                new Promise((_r, reject) => {
                    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
                }),
            ]);
        }
        finally {
            if (timer)
                clearTimeout(timer);
        }
    };
    const onSignal = async (signal) => {
        if (stopping) {
            if (opts.exit ?? true)
                process.exit(1);
            return;
        }
        stopping = true;
        try {
            await withTimeout(opts.onShutdown?.());
        }
        catch (err) {
            log(`shutdown hook failed (${signal})`, err, 'shutdown-hook-failed');
        }
        try {
            await withTimeout(client.destroy());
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
