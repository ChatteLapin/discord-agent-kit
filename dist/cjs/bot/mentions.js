"use strict";
/** Mentions, snowflakes and display names. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DISCORD_EPOCH = exports.NO_MENTIONS_EXCEPT_REPLY = exports.NO_MENTIONS = void 0;
exports.mentionOnly = mentionOnly;
exports.isSnowflake = isSnowflake;
exports.snowflakeToDate = snowflakeToDate;
exports.dateToSnowflake = dateToSnowflake;
exports.compareSnowflakes = compareSnowflakes;
exports.mentionUser = mentionUser;
exports.displayNameOf = displayNameOf;
exports.nameCandidates = nameCandidates;
/** Mentions off: nobody is pinged (users, roles, @everyone, or the author of the replied message). */
exports.NO_MENTIONS = { parse: [], repliedUser: false };
/**
 * Mentions in the text are off, but the author of the replied message still gets the reply notification
 * (Discord's usual reply behaviour).
 */
exports.NO_MENTIONS_EXCEPT_REPLY = { parse: [], repliedUser: true };
/**
 * Ping only these users (and nobody else). Repeated IDs are given once: Discord refuses duplicates. The author of the replied message is not pinged
 * unless `repliedUser: true` is passed.
 */
function mentionOnly(userIds, opts = {}) {
    return { parse: [], users: [...new Set(userIds.filter(isSnowflake))], repliedUser: opts.repliedUser === true };
}
/** Discord IDs are 17 to 20 digit numbers. */
function isSnowflake(id) {
    return typeof id === 'string' && /^[0-9]{17,20}$/.test(id);
}
/** Discord's epoch (2015-01-01T00:00:00Z) in milliseconds. */
exports.DISCORD_EPOCH = 1420070400000n;
/** When the snowflake was created. */
function snowflakeToDate(id) {
    return new Date(Number((BigInt(id) >> 22n) + exports.DISCORD_EPOCH));
}
/** The smallest snowflake at `date`: use it as `after`/`before` to page messages by time. */
function dateToSnowflake(date) {
    const ms = BigInt(typeof date === 'number' ? Math.floor(date) : date.getTime());
    if (ms < exports.DISCORD_EPOCH)
        return '0';
    return ((ms - exports.DISCORD_EPOCH) << 22n).toString();
}
/** Compare two snowflakes numerically (-1, 0, 1), for sorting. */
function compareSnowflakes(a, b) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x < y ? -1 : x > y ? 1 : 0;
}
/** `<@id>` with a mention setting that pings that user only, or the fallback text when the ID is not valid. */
function mentionUser(id, fallback) {
    if (isSnowflake(id))
        return { text: `<@${id}>`, allowedMentions: mentionOnly([id]) };
    return { text: fallback, allowedMentions: mentionOnly([]) };
}
/**
 * The name to show for the author of a message or the user of an interaction:
 * server nickname, then global display name, then username.
 * Accepts a Message, an Interaction, or `{ user, member }`.
 */
function displayNameOf(source) {
    const user = source.author ?? source.user ?? {};
    const member = (source.member ?? null);
    return (member?.displayName ??
        member?.nickname ??
        member?.nick ??
        user.displayName ??
        user.globalName ??
        user.global_name ??
        user.username ??
        '');
}
/** Names a person may be called by, most specific first, without duplicates (for matching typed names). */
function nameCandidates(user, member) {
    const all = [member?.nickname ?? member?.nick, user.globalName ?? user.global_name, user.username];
    return [...new Set(all.filter((n) => typeof n === 'string' && n.length > 0))];
}
