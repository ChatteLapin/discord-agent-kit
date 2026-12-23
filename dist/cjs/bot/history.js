"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.iterateMessages = iterateMessages;
exports.fetchConversation = fetchConversation;
/** Reading message history page by page. */
const mentions_js_1 = require("./mentions.js");
/**
 * Yield messages one by one: newest first going back (default, or from `before`),
 * or oldest first going forward when `after` is given. Use dateToSnowflake() to start at a time.
 */
async function* iterateMessages(channel, opts = {}) {
    const pageSize = Math.min(Math.max(opts.pageSize ?? 100, 1), 100);
    const maxPages = opts.maxPages ?? 50;
    const forward = opts.after !== undefined;
    let cursor = forward ? opts.after : opts.before;
    let count = 0;
    if (opts.limit !== undefined && opts.limit <= 0)
        return;
    for (let page = 0; page < maxPages; page++) {
        const req = { limit: pageSize };
        if (cursor !== undefined)
            req[forward ? 'after' : 'before'] = cursor;
        const batch = [...(await channel.messages.fetch(req)).values()];
        if (batch.length === 0)
            return;
        batch.sort((a, b) => (forward ? (0, mentions_js_1.compareSnowflakes)(a.id, b.id) : (0, mentions_js_1.compareSnowflakes)(b.id, a.id)));
        for (const m of batch) {
            yield m;
            if (opts.limit !== undefined && ++count >= opts.limit)
                return;
        }
        cursor = batch[batch.length - 1].id;
        if (batch.length < pageSize)
            return;
    }
}
/**
 * Recent messages around `message`, oldest first, for giving a conversation to a model:
 * the last `limit` messages of the channel up to `message`, plus — when it replies to an older message —
 * that message and the `replyContext` messages before it. Duplicates are removed.
 */
async function fetchConversation(message, opts = {}) {
    const byId = new Map();
    const add = (list) => {
        for (const m of list)
            byId.set(m.id, m);
    };
    const channel = message.channel;
    add((await channel.messages.fetch({ limit: Math.min(opts.limit ?? 15, 100), before: message.id })).values());
    byId.set(message.id, message);
    let replyTo;
    const refId = message.reference?.messageId;
    if (refId) {
        try {
            replyTo = await channel.messages.fetch(refId);
            byId.set(replyTo.id, replyTo);
            const ctx = opts.replyContext ?? 10;
            if (ctx > 0)
                add((await channel.messages.fetch({ limit: Math.min(ctx, 100), before: refId })).values());
        }
        catch {
            /* the replied message may be deleted */
        }
    }
    const messages = [...byId.values()].sort((a, b) => (0, mentions_js_1.compareSnowflakes)(a.id, b.id));
    return replyTo ? { messages, replyTo } : { messages };
}
