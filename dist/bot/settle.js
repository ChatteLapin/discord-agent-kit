import { IS_COMPONENTS_V2, textContainer } from './components.js';
import { DiscordErrorCode, hasDiscordCode } from './errors.js';
import { NO_MENTIONS } from './mentions.js';
import { DISCORD_LIMITS, clip } from './text.js';
/** Error codes that mean "the message cannot be edited any more" (deleted, or the bot lost access). */
export const SETTLE_GONE_CODES = [
    DiscordErrorCode.UnknownMessage,
    DiscordErrorCode.UnknownChannel,
    DiscordErrorCode.MissingAccess,
    DiscordErrorCode.MissingPermissions,
    DiscordErrorCode.ThreadArchived,
    DiscordErrorCode.ThreadLocked,
];
/** @internal The edit body both settleMessage versions send: clipped text, components removed. */
export function settleBody(content, opts = {}) {
    const extra = opts.components ?? [];
    const body = opts.componentsV2
        ? { flags: IS_COMPONENTS_V2, components: [textContainer(clip(content, DISCORD_LIMITS.v2TextTotal)), ...extra] }
        : { content: clip(content, DISCORD_LIMITS.content), components: extra };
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
export async function settleMessage(channel, messageId, content, opts = {}) {
    try {
        await channel.messages.edit(messageId, { ...settleBody(content, opts), allowedMentions: NO_MENTIONS });
        return true;
    }
    catch (err) {
        if (hasDiscordCode(err, ...SETTLE_GONE_CODES))
            return false;
        throw err;
    }
}
