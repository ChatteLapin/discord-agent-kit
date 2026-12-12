/** Parse a Discord timestamp (UTC when no offset is given), e.g. 2026-12-03T05:05:00.123000+00:00. */
export declare function parseTs(s: unknown): Date;
/** --since: 30m / 6h / 2d, or an ISO time (local time when no offset is given). */
export declare function parseSince(s: string, now: Date): Date;
/** The creation time of a snowflake ID, or null when it is not an integer (Python int()). */
export declare function snowflakeTime(sid: unknown): Date | null;
/** Local time as isoformat(timespec="seconds"), e.g. 2026-12-03T14:50:00+09:00. */
export declare function localIsoSeconds(d: Date): string;
/** Local time as strftime("%Y-%m-%dT%H:%M%z"), e.g. 2026-12-03T15:00+0900. */
export declare function localIsoMinutesCompact(d: Date): string;
/** Local time as strftime("%Y-%m-%d %H:%M"). */
export declare function localShort(d: Date): string;
/** "<t:unix>" -> local time, or null when Python's datetime would refuse the value. */
export declare function formatUnixSeconds(digits: string): string | null;
