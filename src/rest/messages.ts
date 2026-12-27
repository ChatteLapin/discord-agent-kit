/** Sending messages over REST (bot token or webhook), with mentions off unless asked for. */

import { splitForDiscord, type SplitOptions } from '../bot/text.js';
import { hasDiscordCode } from '../bot/errors.js';
import { SETTLE_GONE_CODES, settleBody, type SettleOptions } from '../bot/settle.js';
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
export const NO_MENTIONS_RAW: AllowedMentions = { parse: [] };

/** Raw message payload (the fields this kit touches; anything else is passed through). */
export interface MessagePayload {
  content?: string;
  embeds?: unknown[];
  components?: unknown[];
  flags?: number;
  allowed_mentions?: AllowedMentions;
  message_reference?: { message_id: string; fail_if_not_exists?: boolean };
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

function safe<P extends MessagePayload>(payload: P): P {
  return payload.allowed_mentions === undefined ? { ...payload, allowed_mentions: NO_MENTIONS_RAW } : payload;
}

/** POST /channels/{id}/messages. Mentions are off unless the payload sets allowed_mentions. */
export function createMessage(rest: DiscordRest, channelId: string, payload: MessagePayload | string,
  opts: MessageOptions = {}): Promise<RawMessage> {
  const p = typeof payload === 'string' ? { content: payload } : payload;
  return rest.post<RawMessage>(`/channels/${channelId}/messages`, safe(p), opts.files ? { files: opts.files } : {});
}

/**
 * PATCH /channels/{id}/messages/{id}. With `files`, the message's attachments are replaced by those files
 * (Discord keeps only the attachments listed in the edit). Without files, attachments are left alone.
 */
export function editMessage(rest: DiscordRest, channelId: string, messageId: string,
  payload: MessagePayload | string, opts: MessageOptions = {}): Promise<RawMessage> {
  const p = typeof payload === 'string' ? { content: payload } : payload;
  return rest.patch<RawMessage>(`/channels/${channelId}/messages/${messageId}`, safe(p), opts.files ? { files: opts.files } : {});
}

/**
 * Close a question answered somewhere else: replace the text with the outcome and remove the components
 * (or keep `opts.components`). Nobody is pinged. Returns false when the message is gone or can no longer
 * be edited (same codes as the bot version); other errors throw. Embeds and attachments are left alone unless
 * `opts.embeds` is given.
 */
export async function settleMessage(rest: DiscordRest, channelId: string, messageId: string, content: string,
  opts: SettleOptions = {}): Promise<boolean> {
  try {
    await editMessage(rest, channelId, messageId, settleBody(content, opts));
    return true;
  } catch (err) {
    if (hasDiscordCode(err, ...SETTLE_GONE_CODES)) return false;
    throw err;
  }
}

export interface ChunkedSendOptions extends SplitOptions {
  /** Applied to every piece. Default: no pings. */
  allowedMentions?: AllowedMentions;
  /** Attached to the last piece. */
  files?: RestFile[];
  /** Reply to this message with the first piece. */
  replyTo?: string;
}

/** Split long text and send it as consecutive messages. Returns the created messages. */
export async function sendMessageChunks(rest: DiscordRest, channelId: string, text: string,
  opts: ChunkedSendOptions = {}): Promise<RawMessage[]> {
  const pieces = splitForDiscord(text, opts);
  if (pieces.length === 0 && opts.files?.length) pieces.push('');
  const sent: RawMessage[] = [];
  for (const [i, content] of pieces.entries()) {
    const payload: MessagePayload = { content, allowed_mentions: opts.allowedMentions ?? NO_MENTIONS_RAW };
    if (i === 0 && opts.replyTo) payload.message_reference = { message_id: opts.replyTo, fail_if_not_exists: false };
    const last = i === pieces.length - 1;
    sent.push(await createMessage(rest, channelId, payload, last && opts.files ? { files: opts.files } : {}));
  }
  return sent;
}

/** Open (or reuse) the DM channel with a user. */
export async function openDM(rest: DiscordRest, userId: string): Promise<string> {
  const ch = await rest.post<{ id: string }>('/users/@me/channels', { recipient_id: userId });
  return ch.id;
}

export interface WebhookTarget {
  id: string;
  token: string;
}

/** Parse a webhook URL (discord.com, discordapp.com, canary/ptb). Returns null if it is not one. */
export function parseWebhookUrl(url: string): WebhookTarget | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || !/^(?:(?:canary|ptb)\.)?discord(?:app)?\.com$/.test(u.hostname)) return null;
  const m = /^\/api(?:\/v\d+)?\/webhooks\/(\d{17,20})\/([\w-]+)\/?$/.exec(u.pathname);
  return m ? { id: m[1]!, token: m[2]! } : null;
}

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
export async function executeWebhook(rest: DiscordRest, target: string | WebhookTarget,
  payload: MessagePayload | string, opts: WebhookOptions = {}): Promise<RawMessage | null> {
  const t = typeof target === 'string' ? parseWebhookUrl(target) : target;
  if (!t) throw new TypeError('not a Discord webhook URL');
  if (!/^\d{17,20}$/.test(t.id) || !/^[\w-]+$/.test(t.token)) throw new TypeError('malformed webhook id or token');
  const p: MessagePayload = safe(typeof payload === 'string' ? { content: payload } : { ...payload });
  if (opts.username !== undefined) p.username = opts.username;
  if (opts.avatarUrl !== undefined) p.avatar_url = opts.avatarUrl;
  const res = await rest.post<RawMessage | null>(`/webhooks/${t.id}/${t.token}`, p, {
    auth: false,
    query: { wait: opts.wait ? true : undefined, thread_id: opts.threadId, with_components: p.components?.length ? true : undefined },
    ...(opts.files ? { files: opts.files } : {}),
  });
  return opts.wait ? res : null;
}
