"use strict";
/** Recognizing Discord API errors and describing them for logs without leaking tokens. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DiscordErrorCode = void 0;
exports.discordErrorCode = discordErrorCode;
exports.hasDiscordCode = hasDiscordCode;
exports.mayHaveArrived = mayHaveArrived;
exports.redactDiscordUrl = redactDiscordUrl;
exports.describeDiscordError = describeDiscordError;
/** JSON error codes worth handling (https://discord.com/developers/docs/topics/opcodes-and-status-codes). */
exports.DiscordErrorCode = {
    UnknownChannel: 10003,
    UnknownMessage: 10008,
    UnknownWebhook: 10015,
    UnknownInteraction: 10062,
    MissingAccess: 50001,
    CannotSendMessagesToThisUser: 50007,
    MissingPermissions: 50013,
    InteractionAlreadyAcknowledged: 40060,
    ThreadArchived: 50083,
    ThreadLocked: 160005,
};
/** The Discord JSON error code of an error (from discord.js DiscordAPIError or a raw response), if any. */
function discordErrorCode(err) {
    if (typeof err !== 'object' || err === null)
        return undefined;
    const e = err;
    const code = typeof e.code === 'number' ? e.code : e.rawError?.code;
    return typeof code === 'number' ? code : undefined;
}
/** True when the error carries one of these Discord error codes. */
function hasDiscordCode(err, ...codes) {
    const code = discordErrorCode(err);
    return code !== undefined && codes.includes(code);
}
const LOST_ON_THE_WAY = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT']);
/**
 * True when a failed request (an error from discord.js or fetch) may have been carried out anyway: a timeout, a connection lost on the way, or a 5xx.
 * Sending the same thing again could then post it twice.
 */
function mayHaveArrived(err) {
    for (let e = err, depth = 0; typeof e === 'object' && e !== null && depth < 5; depth++) {
        const { status, name, code, cause } = e;
        if (typeof status === 'number' && status > 0)
            return status >= 500;
        if (name === 'AbortError' || name === 'TimeoutError')
            return true;
        if (typeof code === 'string' && (LOST_ON_THE_WAY.has(code) || (code.startsWith('UND_ERR_') && code !== 'UND_ERR_CONNECT_TIMEOUT')))
            return true;
        e = cause;
    }
    return false;
}
/** Remove webhook and interaction tokens from a Discord API URL. */
function redactDiscordUrl(url) {
    return url
        .replace(/(\/webhooks\/\d+\/)[^/?#]+/g, '$1[token]')
        .replace(/(\/interactions\/\d+\/)[^/?#]+/g, '$1[token]');
}
/** A short, log-safe description of an error (tokens in URLs are removed). */
function describeDiscordError(err) {
    if (typeof err !== 'object' || err === null)
        return { message: redactDiscordUrl(String(err)) };
    const e = err;
    const info = { message: redactDiscordUrl(typeof e.message === 'string' ? e.message : String(err)) };
    const code = discordErrorCode(err);
    if (code !== undefined)
        info.code = code;
    if (typeof e.status === 'number')
        info.status = e.status;
    if (typeof e.method === 'string')
        info.method = e.method;
    if (typeof e.url === 'string')
        info.url = redactDiscordUrl(e.url);
    return info;
}
