import { SUPPRESS_NOTIFICATIONS, addFlag, withMentions } from './components.js';
import { hasDiscordCode, DiscordErrorCode, discordErrorCode, mayHaveArrived } from './errors.js';
import { NO_MENTIONS, mentionOnly } from './mentions.js';
import { splitForDiscord } from './text.js';
/** Run a caller's logging callback. Its own errors are ignored: these functions promise not to throw. */
function report(fn) {
    try {
        fn();
    }
    catch {
        // ignore a failing logger
    }
}
async function sendPieces(first, rest, content, opts) {
    const pieces = splitForDiscord(content, opts);
    const mentions = (i) => (typeof opts.allowedMentions === 'function' ? opts.allowedMentions(i) : opts.allowedMentions) ?? NO_MENTIONS;
    const base = (opts.silent ? { flags: SUPPRESS_NOTIFICATIONS } : {});
    const sent = [];
    for (const [i, piece] of pieces.entries()) {
        const body = { ...base, allowedMentions: mentions(i), content: piece };
        if (i === 0) {
            if (opts.files?.length) {
                try {
                    sent.push(await first({ ...body, files: opts.files }));
                    continue;
                }
                catch (err) {
                    if (!opts.retryWithoutFiles || mayHaveArrived(err))
                        throw err;
                    opts.onFilesRejected?.(err);
                }
            }
            sent.push(await first(body));
        }
        else {
            sent.push(await rest(body));
        }
    }
    return sent;
}
/**
 * Reply with long text, split into pieces. Nobody is pinged unless `allowedMentions` says so.
 * The third argument may be a number (the piece size) for short calls.
 */
export async function replyInChunks(message, content, opts = {}) {
    const o = typeof opts === 'number' ? { limit: opts } : opts;
    const channel = message.channel;
    const reply = (b) => message.reply(b);
    const rest = o.continuation === 'send' && channel.send ? (b) => channel.send(b) : reply;
    return sendPieces(reply, rest, content, o);
}
/** Post long text to a channel, split into pieces. */
export async function sendInChunks(channel, content, opts = {}) {
    const o = typeof opts === 'number' ? { limit: opts } : opts;
    const send = (b) => channel.send(b);
    return sendPieces(send, send, content, o);
}
/** Thrown when a channel exists (or was not found) but the bot cannot post in it. `code` is "NOT_SENDABLE". */
export class NotSendableChannelError extends Error {
    channelId;
    code = 'NOT_SENDABLE';
    constructor(channelId) {
        super(`channel ${channelId} is not a channel the bot can send to`);
        this.channelId = channelId;
        this.name = 'NotSendableChannelError';
    }
}
/** Fetch a channel the bot can post in. Throws NotSendableChannelError, or the fetch error (unknown channel, network). */
export async function fetchSendableChannel(client, channelId) {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !('isSendable' in channel) || !channel.isSendable())
        throw new NotSendableChannelError(channelId);
    return channel;
}
/**
 * Send to a channel by ID. Never throws: returns null on failure (after calling onError),
 * so a notification failure does not stop the work that triggered it.
 */
export async function sendTo(client, channelId, payload, opts = {}) {
    try {
        const channel = await fetchSendableChannel(client, channelId);
        let body = typeof payload === 'string' ? { content: payload } : { ...payload };
        body = withMentions(body, opts.mentionUsers ? mentionOnly(opts.mentionUsers) : NO_MENTIONS);
        if (opts.silent)
            body.flags = addFlag(body.flags, SUPPRESS_NOTIFICATIONS);
        return await channel.send(body);
    }
    catch (err) {
        report(() => opts.onError?.(err));
        return null;
    }
}
/** Send a DM. Never throws. `code` 50007 means the user does not accept DMs from the bot. */
export async function sendDM(user, payload) {
    try {
        const body = typeof payload === 'string' ? { content: payload } : payload;
        return { ok: true, message: await user.send(withMentions(body, NO_MENTIONS)) };
    }
    catch (error) {
        const code = discordErrorCode(error);
        return code === undefined ? { ok: false, error } : { ok: false, code, error };
    }
}
/** DM several users by ID, one after another. Never throws. */
export async function dmUsers(client, userIds, payload) {
    let sent = 0;
    const failed = [];
    for (const id of userIds) {
        try {
            const user = await client.users.fetch(id);
            const r = await sendDM(user, payload);
            if (r.ok)
                sent++;
            else
                failed.push(r.code === undefined ? { id, error: r.error } : { id, code: r.code, error: r.error });
        }
        catch (error) {
            const code = discordErrorCode(error);
            failed.push(code === undefined ? { id, error } : { id, code, error });
        }
    }
    return { sent, total: userIds.length, failed };
}
/**
 * DM the author of a message; when that fails (by default only because DMs are closed), reply in the channel instead.
 * Returns where it went, or null when it could not be delivered.
 */
export async function dmOrReply(message, dmPayload, replyPayload, opts = {}) {
    const r = await sendDM(message.author, dmPayload);
    if (r.ok)
        return 'dm';
    report(() => opts.onDmError?.(r.error, r.code));
    if ((opts.fallbackOn ?? 'closed') === 'closed' && !hasDiscordCode(r.error, DiscordErrorCode.CannotSendMessagesToThisUser))
        return null;
    try {
        const body = typeof replyPayload === 'string' ? { content: replyPayload } : replyPayload;
        await message.reply(withMentions(body, NO_MENTIONS));
        return 'reply';
    }
    catch (err) {
        report(() => opts.onReplyError?.(err));
        return null;
    }
}
/**
 * Reply to a message without throwing: returns the reply, or null when it could not be sent.
 * Mentions set in the payload win over `opts.allowedMentions`.
 */
export async function replyQuietly(message, payload, opts = {}) {
    try {
        const body = typeof payload === 'string' ? { content: payload } : payload;
        return await message.reply(withMentions(body, opts.allowedMentions ?? NO_MENTIONS));
    }
    catch (err) {
        try {
            opts.onError?.(err);
        }
        catch {
            // the logger failed: still never throw
        }
        return null;
    }
}
/**
 * Keep "Bot is typing…" visible until the returned stop function is called.
 * Discord shows it for about 10 seconds per call, so it is sent again every 8 seconds; it stops by itself after maxMs.
 */
export function keepTyping(channel, opts = {}) {
    const every = opts.everyMs ?? 8000;
    const max = opts.maxMs ?? 5 * 60_000;
    const send = () => {
        channel.sendTyping().catch(() => undefined);
    };
    send();
    const timer = setInterval(send, every);
    const limit = setTimeout(() => clearInterval(timer), max);
    return () => {
        clearInterval(timer);
        clearTimeout(limit);
    };
}
