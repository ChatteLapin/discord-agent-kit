interface MessageLike {
    id: string;
}
interface Fetchable<M extends MessageLike> {
    messages: {
        fetch(options: {
            limit: number;
            before?: string;
            after?: string;
        }): Promise<{
            values(): Iterable<M>;
        }>;
    };
}
export interface IterateOptions {
    /** Start before this message ID (going back in time). Default: the newest message. */
    before?: string;
    /** Read forward from after this message ID (oldest first) instead of going back. */
    after?: string;
    /** Stop after this many messages in total. */
    limit?: number;
    /** Messages per request (1–100). Default 100. */
    pageSize?: number;
    /** Stop after this many requests. Default 50. */
    maxPages?: number;
}
/**
 * Yield messages one by one: newest first going back (default, or from `before`),
 * or oldest first going forward when `after` is given. Use dateToSnowflake() to start at a time.
 */
export declare function iterateMessages<M extends MessageLike>(channel: Fetchable<M>, opts?: IterateOptions): AsyncGenerator<M>;
interface ConversationMessage extends MessageLike {
    reference?: {
        messageId?: string | undefined;
    } | null;
    channel: Fetchable<ConversationMessage> & {
        messages: {
            fetch(id: string): Promise<ConversationMessage>;
        };
    };
}
/**
 * Recent messages around `message`, oldest first, for giving a conversation to a model:
 * the last `limit` messages of the channel up to `message`, plus — when it replies to an older message —
 * that message and the `replyContext` messages before it. Duplicates are removed.
 */
export declare function fetchConversation<M extends ConversationMessage>(message: M, opts?: {
    limit?: number;
    replyContext?: number;
}): Promise<{
    messages: M[];
    replyTo?: M;
}>;
export {};
