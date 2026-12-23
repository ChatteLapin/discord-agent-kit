/** Reading message history page by page. */
import { compareSnowflakes } from './mentions.js';

interface MessageLike {
  id: string;
}

interface Fetchable<M extends MessageLike> {
  messages: {
    fetch(options: { limit: number; before?: string; after?: string }): Promise<{ values(): Iterable<M> }>;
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
export async function* iterateMessages<M extends MessageLike>(channel: Fetchable<M>, opts: IterateOptions = {}): AsyncGenerator<M> {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 100, 1), 100);
  const maxPages = opts.maxPages ?? 50;
  const forward = opts.after !== undefined;
  let cursor = forward ? opts.after : opts.before;
  let count = 0;
  if (opts.limit !== undefined && opts.limit <= 0) return;
  for (let page = 0; page < maxPages; page++) {
    const req: { limit: number; before?: string; after?: string } = { limit: pageSize };
    if (cursor !== undefined) req[forward ? 'after' : 'before'] = cursor;
    const batch = [...(await channel.messages.fetch(req)).values()];
    if (batch.length === 0) return;
    batch.sort((a, b) => (forward ? compareSnowflakes(a.id, b.id) : compareSnowflakes(b.id, a.id)));
    for (const m of batch) {
      yield m;
      if (opts.limit !== undefined && ++count >= opts.limit) return;
    }
    cursor = batch[batch.length - 1]!.id;
    if (batch.length < pageSize) return;
  }
}

interface ConversationMessage extends MessageLike {
  reference?: { messageId?: string | undefined } | null;
  channel: Fetchable<ConversationMessage> & { messages: { fetch(id: string): Promise<ConversationMessage> } };
}

/**
 * Recent messages around `message`, oldest first, for giving a conversation to a model:
 * the last `limit` messages of the channel up to `message`, plus — when it replies to an older message —
 * that message and the `replyContext` messages before it. Duplicates are removed.
 */
export async function fetchConversation<M extends ConversationMessage>(
  message: M,
  opts: { limit?: number; replyContext?: number } = {},
): Promise<{ messages: M[]; replyTo?: M }> {
  const byId = new Map<string, M>();
  const add = (list: Iterable<M>) => {
    for (const m of list) byId.set(m.id, m);
  };
  const channel = message.channel as unknown as Fetchable<M> & { messages: { fetch(id: string): Promise<M> } };
  add((await channel.messages.fetch({ limit: Math.min(opts.limit ?? 15, 100), before: message.id })).values());
  byId.set(message.id, message);
  let replyTo: M | undefined;
  const refId = message.reference?.messageId;
  if (refId) {
    try {
      replyTo = await channel.messages.fetch(refId);
      byId.set(replyTo.id, replyTo);
      const ctx = opts.replyContext ?? 10;
      if (ctx > 0) add((await channel.messages.fetch({ limit: Math.min(ctx, 100), before: refId })).values());
    } catch {
      /* the replied message may be deleted */
    }
  }
  const messages = [...byId.values()].sort((a, b) => compareSnowflakes(a.id, b.id));
  return replyTo ? { messages, replyTo } : { messages };
}
