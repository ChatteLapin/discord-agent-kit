"use strict";
/** Sending messages over REST (bot token or webhook), with mentions off unless asked for. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NO_MENTIONS_RAW = void 0;
exports.createMessage = createMessage;
exports.editMessage = editMessage;
exports.settleMessage = settleMessage;
exports.sendMessageChunks = sendMessageChunks;
exports.openDM = openDM;
exports.parseWebhookUrl = parseWebhookUrl;
exports.executeWebhook = executeWebhook;
const text_js_1 = require("../bot/text.js");
const errors_js_1 = require("../bot/errors.js");
const settle_js_1 = require("../bot/settle.js");
/** No pings at all. */
exports.NO_MENTIONS_RAW = { parse: [] };
function safe(payload) {
    return payload.allowed_mentions === undefined ? { ...payload, allowed_mentions: exports.NO_MENTIONS_RAW } : payload;
}
/** POST /channels/{id}/messages. Mentions are off unless the payload sets allowed_mentions. */
function createMessage(rest, channelId, payload, opts = {}) {
    const p = typeof payload === 'string' ? { content: payload } : payload;
    return rest.post(`/channels/${channelId}/messages`, safe(p), opts.files ? { files: opts.files } : {});
}
/**
 * PATCH /channels/{id}/messages/{id}. With `files`, the message's attachments are replaced by those files
 * (Discord keeps only the attachments listed in the edit). Without files, attachments are left alone.
 */
function editMessage(rest, channelId, messageId, payload, opts = {}) {
    const p = typeof payload === 'string' ? { content: payload } : payload;
    return rest.patch(`/channels/${channelId}/messages/${messageId}`, safe(p), opts.files ? { files: opts.files } : {});
}
/**
 * Close a question answered somewhere else: replace the text with the outcome and remove the components
 * (or keep `opts.components`). Nobody is pinged. Returns false when the message is gone or can no longer
 * be edited (same codes as the bot version); other errors throw. Embeds and attachments are left alone unless
 * `opts.embeds` is given.
 */
async function settleMessage(rest, channelId, messageId, content, opts = {}) {
    try {
        await editMessage(rest, channelId, messageId, (0, settle_js_1.settleBody)(content, opts));
        return true;
    }
    catch (err) {
        if ((0, errors_js_1.hasDiscordCode)(err, ...settle_js_1.SETTLE_GONE_CODES))
            return false;
        throw err;
    }
}
/** Split long text and send it as consecutive messages. Returns the created messages. */
async function sendMessageChunks(rest, channelId, text, opts = {}) {
    const pieces = (0, text_js_1.splitForDiscord)(text, opts);
    if (pieces.length === 0 && opts.files?.length)
        pieces.push('');
    const sent = [];
    for (const [i, content] of pieces.entries()) {
        const payload = { content, allowed_mentions: opts.allowedMentions ?? exports.NO_MENTIONS_RAW };
        if (i === 0 && opts.replyTo)
            payload.message_reference = { message_id: opts.replyTo, fail_if_not_exists: false };
        const last = i === pieces.length - 1;
        sent.push(await createMessage(rest, channelId, payload, last && opts.files ? { files: opts.files } : {}));
    }
    return sent;
}
/** Open (or reuse) the DM channel with a user. */
async function openDM(rest, userId) {
    const ch = await rest.post('/users/@me/channels', { recipient_id: userId });
    return ch.id;
}
/** Parse a webhook URL (discord.com, discordapp.com, canary/ptb). Returns null if it is not one. */
function parseWebhookUrl(url) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        return null;
    }
    if (u.protocol !== 'https:' || !/^(?:(?:canary|ptb)\.)?discord(?:app)?\.com$/.test(u.hostname))
        return null;
    const m = /^\/api(?:\/v\d+)?\/webhooks\/(\d{17,20})\/([\w-]+)\/?$/.exec(u.pathname);
    return m ? { id: m[1], token: m[2] } : null;
}
/**
 * Execute a webhook. The target is a webhook URL or {id, token}; no bot token is sent. Mentions are off
 * unless the payload sets allowed_mentions. Throws TypeError for a string that is not a webhook URL or a
 * malformed id/token. Components are sent with `with_components`, without which Discord ignores them; a
 * webhook that no application owns can only send those that do not call back, such as link buttons and text.
 * Not retried after a network error or 5xx (it may have posted); pass the message once.
 */
async function executeWebhook(rest, target, payload, opts = {}) {
    const t = typeof target === 'string' ? parseWebhookUrl(target) : target;
    if (!t)
        throw new TypeError('not a Discord webhook URL');
    if (!/^\d{17,20}$/.test(t.id) || !/^[\w-]+$/.test(t.token))
        throw new TypeError('malformed webhook id or token');
    const p = safe(typeof payload === 'string' ? { content: payload } : { ...payload });
    if (opts.username !== undefined)
        p.username = opts.username;
    if (opts.avatarUrl !== undefined)
        p.avatar_url = opts.avatarUrl;
    const res = await rest.post(`/webhooks/${t.id}/${t.token}`, p, {
        auth: false,
        query: { wait: opts.wait ? true : undefined, thread_id: opts.threadId, with_components: p.components?.length ? true : undefined },
        ...(opts.files ? { files: opts.files } : {}),
    });
    return opts.wait ? res : null;
}
