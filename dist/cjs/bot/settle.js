"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SETTLE_GONE_CODES = void 0;
exports.settleBody = settleBody;
exports.settleMessage = settleMessage;
const components_js_1 = require("./components.js");
const errors_js_1 = require("./errors.js");
const mentions_js_1 = require("./mentions.js");
const text_js_1 = require("./text.js");
/** Error codes that mean "the message cannot be edited any more" (deleted, or the bot lost access). */
exports.SETTLE_GONE_CODES = [
    errors_js_1.DiscordErrorCode.UnknownMessage,
    errors_js_1.DiscordErrorCode.UnknownChannel,
    errors_js_1.DiscordErrorCode.MissingAccess,
    errors_js_1.DiscordErrorCode.MissingPermissions,
    errors_js_1.DiscordErrorCode.ThreadArchived,
    errors_js_1.DiscordErrorCode.ThreadLocked,
];
/** @internal The edit body both settleMessage versions send: clipped text, components removed. */
function settleBody(content, opts = {}) {
    const extra = opts.components ?? [];
    const body = opts.componentsV2
        ? { flags: components_js_1.IS_COMPONENTS_V2, components: [(0, components_js_1.textContainer)((0, text_js_1.clip)(content, text_js_1.DISCORD_LIMITS.v2TextTotal)), ...extra] }
        : { content: (0, text_js_1.clip)(content, text_js_1.DISCORD_LIMITS.content), components: extra };
    if (opts.embeds !== undefined)
        body.embeds = opts.embeds;
    return body;
}
/**
 * Close a question that was answered somewhere else (a web page, another command): replace the message's text
 * with the outcome and remove its buttons, so nobody can press them any more. Nobody is pinged.
 * Embeds and attachments are left alone unless `opts.embeds` is given.
 * Returns false when the message cannot be edited any more (SETTLE_GONE_CODES): deleted, in an archived or locked
 * thread, or the bot lost access. A lost permission is a setup problem too, so log a false rather than ignore it.
 * Other errors throw, including editing another user's message (a wrong id).
 */
async function settleMessage(channel, messageId, content, opts = {}) {
    try {
        await channel.messages.edit(messageId, { ...settleBody(content, opts), allowedMentions: mentions_js_1.NO_MENTIONS });
        return true;
    }
    catch (err) {
        if ((0, errors_js_1.hasDiscordCode)(err, ...exports.SETTLE_GONE_CODES))
            return false;
        throw err;
    }
}
