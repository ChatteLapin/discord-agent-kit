/** Sending messages over REST (bot token or webhook), with mentions off unless asked for. */
import { type SplitOptions } from '../bot/text.js';
import { type SettleOptions } from '../bot/settle.js';
export type { SettleOptions } from '../bot/settle.js';
import type { DiscordRest, RestFile } from './client.js';
/** Raw API allowed_mentions (snake_case). */
export interface AllowedMentions {
    parse?: Array<'users' | 'roles' | 'everyone'>;
    users?: string[];
    roles?: string[];
    replied_user?: boolean;
}
/** No pings at all. */
export declare const NO_MENTIONS_RAW: AllowedMentions;
/** Raw message payload (the fields this kit touches; anything else is passed through). */
export interface MessagePayload {
    content?: string;
    embeds?: unknown[];
    components?: unknown[];
    flags?: number;
    allowed_mentions?: AllowedMentions;
    message_reference?: {
        message_id: string;
        fail_if_not_exists?: boolean;
    };
    [key: string]: unknown;
}
export interface MessageOptions {
    files?: RestFile[];
}
/** A created message (the fields most callers need). */
export interface RawMessage {
    id: string;
    channel_id: string;
    [key: string]: unknown;
}
/** POST /channels/{id}/messages. Mentions are off unless the payload sets allowed_mentions. */
export declare function createMessage(rest: DiscordRest, channelId: string, payload: MessagePayload | string, opts?: MessageOptions): Promise<RawMessage>;
/**
 * PATCH /channels/{id}/messages/{id}. With `files`, the message's attachments are replaced by those files
 * (Discord keeps only the attachments listed in the edit). Without files, attachments are left alone.
 */
export declare function editMessage(rest: DiscordRest, channelId: string, messageId: string, payload: MessagePayload | string, opts?: MessageOptions): Promise<RawMessage>;
/**
 * Close a question answered somewhere else: replace the text with the outcome and remove the components
 * (or keep `opts.components`). Nobody is pinged. Returns false when the message is gone or can no longer
 * be edited (same codes as the bot version); other errors throw. Embeds and attachments are left alone unless
 * `opts.embeds` is given.
 */
export declare function settleMessage(rest: DiscordRest, channelId: string, messageId: string, content: string, opts?: SettleOptions): Promise<boolean>;
export interface ChunkedSendOptions extends SplitOptions {
    /** Applied to every piece. Default: no pings. */
    allowedMentions?: AllowedMentions;
    /** Attached to the last piece. */
    files?: RestFile[];
    /** Reply to this message with the first piece. */
    replyTo?: string;
}
/** Split long text and send it as consecutive messages. Returns the created messages. */
export declare function sendMessageChunks(rest: DiscordRest, channelId: string, text: string, opts?: ChunkedSendOptions): Promise<RawMessage[]>;
/** Open (or reuse) the DM channel with a user. */
export declare function openDM(rest: DiscordRest, userId: string): Promise<string>;
export interface WebhookTarget {
    id: string;
    token: string;
}
/** Parse a webhook URL (discord.com, discordapp.com, canary/ptb). Returns null if it is not one. */
export declare function parseWebhookUrl(url: string): WebhookTarget | null;
export interface WebhookOptions extends MessageOptions {
    /** Wait for the message and return it (otherwise Discord returns nothing). Default false. */
    wait?: boolean;
    /** Post into this thread of the webhook's channel (or forum). */
    threadId?: string;
    username?: string;
    avatarUrl?: string;
}
/**
 * Execute a webhook. The target is a webhook URL or {id, token}; no bot token is sent. Mentions are off
 * unless the payload sets allowed_mentions. Throws TypeError for a string that is not a webhook URL or a
 * malformed id/token. Components are sent with `with_components`, without which Discord ignores them; a
 * webhook that no application owns can only send those that do not call back, such as link buttons and text.
 * Not retried after a network error or 5xx (it may have posted); pass the message once.
 */
export declare function executeWebhook(rest: DiscordRest, target: string | WebhookTarget, payload: MessagePayload | string, opts?: WebhookOptions): Promise<RawMessage | null>;
