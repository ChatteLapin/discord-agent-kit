/** Mentions, snowflakes and display names. */

/** Mentions off: nobody is pinged (users, roles, @everyone, or the author of the replied message). */
export const NO_MENTIONS = { parse: [] as never[], repliedUser: false };

/**
 * Mentions in the text are off, but the author of the replied message still gets the reply notification
 * (Discord's usual reply behaviour).
 */
export const NO_MENTIONS_EXCEPT_REPLY = { parse: [] as never[], repliedUser: true };

/**
 * Ping only these users (and nobody else). Repeated IDs are given once: Discord refuses duplicates. The author of the replied message is not pinged
 * unless `repliedUser: true` is passed.
 */
export function mentionOnly(
  userIds: readonly string[],
  opts: { repliedUser?: boolean } = {},
): { parse: never[]; users: string[]; repliedUser: boolean } {
  return { parse: [], users: [...new Set(userIds.filter(isSnowflake))], repliedUser: opts.repliedUser === true };
}

/** Discord IDs are 17 to 20 digit numbers. */
export function isSnowflake(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9]{17,20}$/.test(id);
}

/** Discord's epoch (2015-01-01T00:00:00Z) in milliseconds. */
export const DISCORD_EPOCH = 1420070400000n;

/** When the snowflake was created. */
export function snowflakeToDate(id: string): Date {
  return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH));
}

/** The smallest snowflake at `date`: use it as `after`/`before` to page messages by time. */
export function dateToSnowflake(date: Date | number): string {
  const ms = BigInt(typeof date === 'number' ? Math.floor(date) : date.getTime());
  if (ms < DISCORD_EPOCH) return '0';
  return ((ms - DISCORD_EPOCH) << 22n).toString();
}

/** Compare two snowflakes numerically (-1, 0, 1), for sorting. */
export function compareSnowflakes(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** `<@id>` with a mention setting that pings that user only, or the fallback text when the ID is not valid. */
export function mentionUser(id: string | null | undefined, fallback: string): {
  text: string;
  allowedMentions: { parse: never[]; users: string[]; repliedUser: boolean };
} {
  if (isSnowflake(id)) return { text: `<@${id}>`, allowedMentions: mentionOnly([id]) };
  return { text: fallback, allowedMentions: mentionOnly([]) };
}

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
export function displayNameOf(source: {
  member?: unknown;
  author?: UserLike;
  user?: UserLike;
}): string {
  const user = source.author ?? source.user ?? {};
  const member = (source.member ?? null) as MemberLike | null;
  return (
    member?.displayName ??
    member?.nickname ??
    member?.nick ??
    user.displayName ??
    user.globalName ??
    user.global_name ??
    user.username ??
    ''
  );
}

/** Names a person may be called by, most specific first, without duplicates (for matching typed names). */
export function nameCandidates(user: UserLike, member?: MemberLike | null): string[] {
  const all = [member?.nickname ?? member?.nick, user.globalName ?? user.global_name, user.username];
  return [...new Set(all.filter((n): n is string => typeof n === 'string' && n.length > 0))];
}
