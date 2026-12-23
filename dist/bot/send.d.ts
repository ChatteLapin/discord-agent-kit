/** Sending: long text in pieces, to a channel by ID, DMs, and the typing indicator. */
import type { Client, Message, MessageCreateOptions, MessageReplyOptions } from 'discord.js';
import { type SplitOptions } from './text.js';
type AllowedMentions = MessageCreateOptions['allowedMentions'];
export interface ChunkOptions extends SplitOptions {
    /**
     * Mention settings. Default: nobody is pinged. A function gets the piece index (0 = first),
     * e.g. `i => i === 0 ? mentionOnly([ownerId]) : NO_MENTIONS` to ping someone once.
     */
    allowedMentions?: AllowedMentions | ((index: number) => AllowedMentions);
    /** Attachments sent with the first piece. */
    files?: MessageCreateOptions['files'];
    /**
     * If the first piece is rejected with its files (too large, say), send it again without them. Default false.
     * After a timeout, a lost connection or a 5xx the error is thrown instead: the message may have been posted.
     */
    retryWithoutFiles?: boolean;
    /** Called with the error when the files were rejected and the piece is sent again without them. */
    onFilesRejected?: (err: unknown) => void;
    /** Pieces after the first: reply to the message again ("reply", default) or post plainly in the channel ("send"). */
    continuation?: 'reply' | 'send';
    /** Send as "@silent" (no push notification). Default false. */
    silent?: boolean;
}
interface ReplyTarget {
    reply(options: MessageReplyOptions): Promise<Message>;
    channel: unknown;
}
/**
 * Reply with long text, split into pieces. Nobody is pinged unless `allowedMentions` says so.
 * The third argument may be a number (the piece size) for short calls.
 */
export declare function replyInChunks(message: ReplyTarget, content: string, opts?: number | ChunkOptions): Promise<Message[]>;
interface SendableLike {
    send(options: MessageCreateOptions): Promise<Message>;
}
/** Post long text to a channel, split into pieces. */
export declare function sendInChunks(channel: SendableLike, content: string, opts?: number | ChunkOptions): Promise<Message[]>;
/** Thrown when a channel exists (or was not found) but the bot cannot post in it. `code` is "NOT_SENDABLE". */
export declare class NotSendableChannelError extends Error {
    readonly channelId: string;
    readonly code = "NOT_SENDABLE";
    constructor(channelId: string);
}
/** Fetch a channel the bot can post in. Throws NotSendableChannelError, or the fetch error (unknown channel, network). */
export declare function fetchSendableChannel(client: Client, channelId: string): Promise<SendableLike>;
export interface SendToOptions {
    /** "@silent": no push notification. Default false. */
    silent?: boolean;
    /** Ping only these users. Default: nobody (overridden by `allowedMentions` in the payload). */
    mentionUsers?: string[];
    /** Called when sending fails. The function then returns null instead of throwing. */
    onError?: (err: unknown) => void;
}
/**
 * Send to a channel by ID. Never throws: returns null on failure (after calling onError),
 * so a notification failure does not stop the work that triggered it.
 */
export declare function sendTo(client: Client, channelId: string, payload: string | MessageCreateOptions, opts?: SendToOptions): Promise<Message | null>;
export type DmResult = {
    ok: true;
    message: Message;
} | {
    ok: false;
    code?: number;
    error: unknown;
};
/** Send a DM. Never throws. `code` 50007 means the user does not accept DMs from the bot. */
export declare function sendDM(user: {
    send(options: MessageCreateOptions): Promise<Message>;
}, payload: string | MessageCreateOptions): Promise<DmResult>;
export interface DmFailure {
    id: string;
    code?: number;
    error: unknown;
}
/** DM several users by ID, one after another. Never throws. */
export declare function dmUsers(client: Client, userIds: readonly string[], payload: string | MessageCreateOptions): Promise<{
    sent: number;
    total: number;
    failed: DmFailure[];
}>;
export interface DmOrReplyOptions {
    /** When to reply instead: only when the user's DMs are closed (50007, default) or on any DM failure. */
    fallbackOn?: 'closed' | 'any';
    /** Called when the DM failed (before falling back). */
    onDmError?: (err: unknown, code: number | undefined) => void;
    /** Called when the fallback reply failed too. */
    onReplyError?: (err: unknown) => void;
}
/**
 * DM the author of a message; when that fails (by default only because DMs are closed), reply in the channel instead.
 * Returns where it went, or null when it could not be delivered.
 */
export declare function dmOrReply(message: {
    author: {
        send(o: MessageCreateOptions): Promise<Message>;
    };
    reply(o: MessageReplyOptions): Promise<Message>;
}, dmPayload: string | MessageCreateOptions, replyPayload: string | MessageReplyOptions, opts?: DmOrReplyOptions): Promise<'dm' | 'reply' | null>;
export interface ReplyQuietlyOptions {
    /** Mention settings. Default: nobody is pinged (use NO_MENTIONS_EXCEPT_REPLY to keep the reply notification). */
    allowedMentions?: MessageReplyOptions['allowedMentions'];
    /** Called with the error when the reply failed (for logging). Errors thrown here are ignored. */
    onError?: (err: unknown) => void;
}
/**
 * Reply to a message without throwing: returns the reply, or null when it could not be sent.
 * Mentions set in the payload win over `opts.allowedMentions`.
 */
export declare function replyQuietly(message: {
    reply(o: MessageReplyOptions): Promise<Message>;
}, payload: string | MessageReplyOptions, opts?: ReplyQuietlyOptions): Promise<Message | null>;
/**
 * Keep "Bot is typing…" visible until the returned stop function is called.
 * Discord shows it for about 10 seconds per call, so it is sent again every 8 seconds; it stops by itself after maxMs.
 */
export declare function keepTyping(channel: {
    sendTyping(): Promise<unknown>;
}, opts?: {
    everyMs?: number;
    maxMs?: number;
}): () => void;
export {};
