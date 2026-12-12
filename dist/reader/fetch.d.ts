import { type HttpGet, type Sleep } from "./http.js";
import { type Dict } from "./py.js";
/** Check that the channel belongs to the configured guild before anything is read. */
export declare function checkGuild(channelId: string, guildId: string, token: string, http: HttpGet, sleep: Sleep): Promise<Dict>;
/** Check that the thread lives under the allowlisted channel (same guild, parent, thread type). */
export declare function checkThread(threadId: string, parentId: string, guildId: string, token: string, http: HttpGet, sleep: Sleep): Promise<Dict>;
/** Fetch newest first, return oldest first. */
export declare function fetchMessages(channelId: string, limit: number, since: Date | null, token: string, http: HttpGet, sleep: Sleep): Promise<unknown[]>;
/**
 * A thread's last activity (last message, or creation time). The archive time can be up to 7 days
 * after the last message, so it is used only when there is no last message ID.
 */
export declare function threadLast(t: unknown): Date;
/** Threads under the channel (active + archived public), newest activity first. */
export declare function fetchThreads(channelId: string, guildId: string, limit: number, since: Date | null, token: string, http: HttpGet, sleep: Sleep): Promise<unknown[]>;
export interface ThreadRecord {
    id: string;
    name: string;
    last: string;
    messages: unknown;
    archived: boolean;
}
export declare function threadRecords(threads: unknown[]): ThreadRecord[];
