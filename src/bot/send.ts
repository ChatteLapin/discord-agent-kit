/** Sending: long text in pieces, to a channel by ID, DMs, and the typing indicator. */
import type { Client, Message, MessageCreateOptions, MessageReplyOptions } from 'discord.js';
import { SUPPRESS_NOTIFICATIONS, addFlag, withMentions } from './components.js';
import { hasDiscordCode, DiscordErrorCode, discordErrorCode, mayHaveArrived } from './errors.js';
import { NO_MENTIONS, mentionOnly } from './mentions.js';
import { splitForDiscord, type SplitOptions } from './text.js';

/** Run a caller's logging callback. Its own errors are ignored: these functions promise not to throw. */
function report(fn: () => void): void {
  try {
    fn();
  } catch {
    // ignore a failing logger
  }
}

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

async function sendPieces(
  first: (body: MessageCreateOptions) => Promise<Message>,
  rest: (body: MessageCreateOptions) => Promise<Message>,
  content: string,
  opts: ChunkOptions,
): Promise<Message[]> {
  const pieces = splitForDiscord(content, opts);
  const mentions = (i: number): AllowedMentions =>
    (typeof opts.allowedMentions === 'function' ? opts.allowedMentions(i) : opts.allowedMentions) ?? NO_MENTIONS;
  const base = (opts.silent ? { flags: SUPPRESS_NOTIFICATIONS } : {}) as MessageCreateOptions;
  const sent: Message[] = [];
  for (const [i, piece] of pieces.entries()) {
    const body: MessageCreateOptions = { ...base, allowedMentions: mentions(i), content: piece };
    if (i === 0) {
      if (opts.files?.length) {
        try {
          sent.push(await first({ ...body, files: opts.files }));
          continue;
        } catch (err) {
          if (!opts.retryWithoutFiles || mayHaveArrived(err)) throw err;
          opts.onFilesRejected?.(err);
        }
      }
      sent.push(await first(body));
    } else {
      sent.push(await rest(body));
    }
  }
  return sent;
}

/**
 * Reply with long text, split into pieces. Nobody is pinged unless `allowedMentions` says so.
 * The third argument may be a number (the piece size) for short calls.
 */
export async function replyInChunks(message: ReplyTarget, content: string, opts: number | ChunkOptions = {}): Promise<Message[]> {
  const o: ChunkOptions = typeof opts === 'number' ? { limit: opts } : opts;
  const channel = message.channel as { send?(b: MessageCreateOptions): Promise<Message> };
  const reply = (b: MessageCreateOptions) => message.reply(b as MessageReplyOptions);
  const rest = o.continuation === 'send' && channel.send ? (b: MessageCreateOptions) => channel.send!(b) : reply;
  return sendPieces(reply, rest, content, o);
}

interface SendableLike {
  send(options: MessageCreateOptions): Promise<Message>;
}

/** Post long text to a channel, split into pieces. */
export async function sendInChunks(channel: SendableLike, content: string, opts: number | ChunkOptions = {}): Promise<Message[]> {
  const o: ChunkOptions = typeof opts === 'number' ? { limit: opts } : opts;
  const send = (b: MessageCreateOptions) => channel.send(b);
  return sendPieces(send, send, content, o);
}

/** Thrown when a channel exists (or was not found) but the bot cannot post in it. `code` is "NOT_SENDABLE". */
export class NotSendableChannelError extends Error {
  readonly code = 'NOT_SENDABLE';
  constructor(readonly channelId: string) {
    super(`channel ${channelId} is not a channel the bot can send to`);
    this.name = 'NotSendableChannelError';
  }
}

/** Fetch a channel the bot can post in. Throws NotSendableChannelError, or the fetch error (unknown channel, network). */
export async function fetchSendableChannel(client: Client, channelId: string): Promise<SendableLike> {
  const channel = await client.channels.fetch(channelId);
  if (!channel || !('isSendable' in channel) || !channel.isSendable()) throw new NotSendableChannelError(channelId);
  return channel as unknown as SendableLike;
}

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
export async function sendTo(
  client: Client,
  channelId: string,
  payload: string | MessageCreateOptions,
  opts: SendToOptions = {},
): Promise<Message | null> {
  try {
    const channel = await fetchSendableChannel(client, channelId);
    let body: MessageCreateOptions = typeof payload === 'string' ? { content: payload } : { ...payload };
    body = withMentions(body, opts.mentionUsers ? mentionOnly(opts.mentionUsers) : NO_MENTIONS);
    if (opts.silent) (body as { flags: unknown }).flags = addFlag(body.flags, SUPPRESS_NOTIFICATIONS);
    return await channel.send(body);
  } catch (err) {
    report(() => opts.onError?.(err));
    return null;
  }
}

export type DmResult = { ok: true; message: Message } | { ok: false; code?: number; error: unknown };

/** Send a DM. Never throws. `code` 50007 means the user does not accept DMs from the bot. */
export async function sendDM(user: { send(options: MessageCreateOptions): Promise<Message> }, payload: string | MessageCreateOptions): Promise<DmResult> {
  try {
    const body: MessageCreateOptions = typeof payload === 'string' ? { content: payload } : payload;
    return { ok: true, message: await user.send(withMentions(body, NO_MENTIONS)) };
  } catch (error) {
    const code = discordErrorCode(error);
    return code === undefined ? { ok: false, error } : { ok: false, code, error };
  }
}

export interface DmFailure {
  id: string;
  code?: number;
  error: unknown;
}

/** DM several users by ID, one after another. Never throws. */
export async function dmUsers(
  client: Client,
  userIds: readonly string[],
  payload: string | MessageCreateOptions,
): Promise<{ sent: number; total: number; failed: DmFailure[] }> {
  let sent = 0;
  const failed: DmFailure[] = [];
  for (const id of userIds) {
    try {
      const user = await client.users.fetch(id);
      const r = await sendDM(user as unknown as { send(o: MessageCreateOptions): Promise<Message> }, payload);
      if (r.ok) sent++;
      else failed.push(r.code === undefined ? { id, error: r.error } : { id, code: r.code, error: r.error });
    } catch (error) {
      const code = discordErrorCode(error);
      failed.push(code === undefined ? { id, error } : { id, code, error });
    }
  }
  return { sent, total: userIds.length, failed };
}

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
export async function dmOrReply(
  message: { author: { send(o: MessageCreateOptions): Promise<Message> }; reply(o: MessageReplyOptions): Promise<Message> },
  dmPayload: string | MessageCreateOptions,
  replyPayload: string | MessageReplyOptions,
  opts: DmOrReplyOptions = {},
): Promise<'dm' | 'reply' | null> {
  const r = await sendDM(message.author, dmPayload);
  if (r.ok) return 'dm';
  report(() => opts.onDmError?.(r.error, r.code));
  if ((opts.fallbackOn ?? 'closed') === 'closed' && !hasDiscordCode(r.error, DiscordErrorCode.CannotSendMessagesToThisUser)) return null;
  try {
    const body: MessageReplyOptions = typeof replyPayload === 'string' ? { content: replyPayload } : replyPayload;
    await message.reply(withMentions(body, NO_MENTIONS));
    return 'reply';
  } catch (err) {
    report(() => opts.onReplyError?.(err));
    return null;
  }
}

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
export async function replyQuietly(
  message: { reply(o: MessageReplyOptions): Promise<Message> },
  payload: string | MessageReplyOptions,
  opts: ReplyQuietlyOptions = {},
): Promise<Message | null> {
  try {
    const body: MessageReplyOptions = typeof payload === 'string' ? { content: payload } : payload;
    return await message.reply(withMentions(body, opts.allowedMentions ?? NO_MENTIONS));
  } catch (err) {
    try {
      opts.onError?.(err);
    } catch {
      // the logger failed: still never throw
    }
    return null;
  }
}

/**
 * Keep "Bot is typing…" visible until the returned stop function is called.
 * Discord shows it for about 10 seconds per call, so it is sent again every 8 seconds; it stops by itself after maxMs.
 */
export function keepTyping(channel: { sendTyping(): Promise<unknown> }, opts: { everyMs?: number; maxMs?: number } = {}): () => void {
  const every = opts.everyMs ?? 8000;
  const max = opts.maxMs ?? 5 * 60_000;
  const send = () => {
    channel.sendTyping().catch(() => undefined);
  };
  send();
  const timer = setInterval(send, every);
  const limit = setTimeout(() => clearInterval(timer), max);
  return () => {
    clearInterval(timer);
    clearTimeout(limit);
  };
}
