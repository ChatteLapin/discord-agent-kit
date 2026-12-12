"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.removeOwnReaction = removeOwnReaction;
exports.reactSafely = reactSafely;
exports.hasOwnReaction = hasOwnReaction;
exports.resolvePartials = resolvePartials;
/** Remove a reaction this bot added to the message. Errors are ignored. */
async function removeOwnReaction(message, emoji) {
    try {
        const me = message.client.user?.id;
        const reaction = message.reactions.cache.get(emoji);
        if (me && reaction)
            await reaction.users.remove(me);
    }
    catch {
        /* best effort */
    }
}
/** Add a reaction, ignoring errors (missing permission, deleted message). Returns whether it worked. */
async function reactSafely(message, emoji) {
    try {
        await message.react(emoji);
        return true;
    }
    catch {
        return false;
    }
}
/** True when this bot has reacted with `emoji` (from the cache; a "done" marker, for example). */
function hasOwnReaction(message, emoji) {
    const reaction = message.reactions.cache.get(emoji);
    return reaction?.me === true;
}
/**
 * Fetch the full reaction and message when discord.js delivered partial ones
 * (reactions on messages from before the bot started). Returns false when they cannot be fetched.
 */
async function resolvePartials(reaction) {
    try {
        if (reaction.partial)
            await reaction.fetch();
        if (reaction.message.partial)
            await reaction.message.fetch();
        return true;
    }
    catch {
        return false;
    }
}
