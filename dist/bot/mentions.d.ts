/** Mentions, snowflakes and display names. */
/** Mentions off: nobody is pinged (users, roles, @everyone, or the author of the replied message). */
export declare const NO_MENTIONS: {
    parse: never[];
    repliedUser: boolean;
};
/**
 * Mentions in the text are off, but the author of the replied message still gets the reply notification
 * (Discord's usual reply behaviour).
 */
export declare const NO_MENTIONS_EXCEPT_REPLY: {
    parse: never[];
    repliedUser: boolean;
};
/**
 * Ping only these users (and nobody else). Repeated IDs are given once: Discord refuses duplicates. The author of the replied message is not pinged
 * unless `repliedUser: true` is passed.
 */
export declare function mentionOnly(userIds: readonly string[], opts?: {
    repliedUser?: boolean;
}): {
    parse: never[];
    users: string[];
    repliedUser: boolean;
};
/** Discord IDs are 17 to 20 digit numbers. */
export declare function isSnowflake(id: unknown): id is string;
/** Discord's epoch (2015-01-01T00:00:00Z) in milliseconds. */
export declare const DISCORD_EPOCH = 1420070400000n;
/** When the snowflake was created. */
export declare function snowflakeToDate(id: string): Date;
/** The smallest snowflake at `date`: use it as `after`/`before` to page messages by time. */
export declare function dateToSnowflake(date: Date | number): string;
/** Compare two snowflakes numerically (-1, 0, 1), for sorting. */
export declare function compareSnowflakes(a: string, b: string): number;
/** `<@id>` with a mention setting that pings that user only, or the fallback text when the ID is not valid. */
export declare function mentionUser(id: string | null | undefined, fallback: string): {
    text: string;
    allowedMentions: {
        parse: never[];
        users: string[];
        repliedUser: boolean;
    };
};
interface UserLike {
    username?: string;
    displayName?: string;
    globalName?: string | null;
    global_name?: string | null;
}
interface MemberLike {
    displayName?: string;
    nickname?: string | null;
    nick?: string | null;
}
/**
 * The name to show for the author of a message or the user of an interaction:
 * server nickname, then global display name, then username.
 * Accepts a Message, an Interaction, or `{ user, member }`.
 */
export declare function displayNameOf(source: {
    member?: unknown;
    author?: UserLike;
    user?: UserLike;
}): string;
/** Names a person may be called by, most specific first, without duplicates (for matching typed names). */
export declare function nameCandidates(user: UserLike, member?: MemberLike | null): string[];
export {};
