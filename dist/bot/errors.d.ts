/** Recognizing Discord API errors and describing them for logs without leaking tokens. */
/** JSON error codes worth handling (https://discord.com/developers/docs/topics/opcodes-and-status-codes). */
export declare const DiscordErrorCode: {
    readonly UnknownChannel: 10003;
    readonly UnknownMessage: 10008;
    readonly UnknownWebhook: 10015;
    readonly UnknownInteraction: 10062;
    readonly MissingAccess: 50001;
    readonly CannotSendMessagesToThisUser: 50007;
    readonly MissingPermissions: 50013;
    readonly InteractionAlreadyAcknowledged: 40060;
    readonly ThreadArchived: 50083;
    readonly ThreadLocked: 160005;
};
/** The Discord JSON error code of an error (from discord.js DiscordAPIError or a raw response), if any. */
export declare function discordErrorCode(err: unknown): number | undefined;
/** True when the error carries one of these Discord error codes. */
export declare function hasDiscordCode(err: unknown, ...codes: number[]): boolean;
/**
 * True when a failed request (an error from discord.js or fetch) may have been carried out anyway: a timeout, a connection lost on the way, or a 5xx.
 * Sending the same thing again could then post it twice.
 */
export declare function mayHaveArrived(err: unknown): boolean;
/** Remove webhook and interaction tokens from a Discord API URL. */
export declare function redactDiscordUrl(url: string): string;
export interface DiscordErrorInfo {
    message: string;
    code?: number;
    status?: number;
    method?: string;
    url?: string;
}
/** A short, log-safe description of an error (tokens in URLs are removed). */
export declare function describeDiscordError(err: unknown): DiscordErrorInfo;
