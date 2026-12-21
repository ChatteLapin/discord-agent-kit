/** Closing a question that was answered somewhere else: the text becomes the outcome and the buttons go. */
import type { MessageEditOptions } from 'discord.js';
import { IS_COMPONENTS_V2, textContainer } from './components.js';
import { DiscordErrorCode, hasDiscordCode } from './errors.js';
import { NO_MENTIONS } from './mentions.js';
import { DISCORD_LIMITS, clip } from './text.js';

export interface SettleOptions {
  /** Components to leave on the message. Default none: buttons and selects are removed. */
  components?: unknown[];
  /** Embeds to put on the message, e.g. [] to remove an embed that held the question. Default: embeds are left alone. */
  embeds?: unknown[];
  /**
   * The message was sent with Components V2: put the text in a container (V2 messages cannot have plain content).
   * `components` are added after it; their text counts toward the same 4000-character total. Default false.
   */
  componentsV2?: boolean;
}

/** Error codes that mean "the message cannot be edited any more" (deleted, or the bot lost access). */
export const SETTLE_GONE_CODES: readonly number[] = [
  DiscordErrorCode.UnknownMessage,
  DiscordErrorCode.UnknownChannel,
  DiscordErrorCode.MissingAccess,
  DiscordErrorCode.MissingPermissions,
  DiscordErrorCode.ThreadArchived,
  DiscordErrorCode.ThreadLocked,
];

/** @internal The edit body both settleMessage versions send: clipped text, components removed. */
export function settleBody(content: string, opts: SettleOptions = {}): { content?: string; components: unknown[]; flags?: number; embeds?: unknown[] } {
  const extra = opts.components ?? [];
  const body: { content?: string; components: unknown[]; flags?: number; embeds?: unknown[] } = opts.componentsV2
    ? { flags: IS_COMPONENTS_V2, components: [textContainer(clip(content, DISCORD_LIMITS.v2TextTotal)), ...extra] }
    : { content: clip(content, DISCORD_LIMITS.content), components: extra };
  if (opts.embeds !== undefined) body.embeds = opts.embeds;
  return body;
}

/**
 * Close a question that was answered somewhere else (a web page, another command): replace the message's text
 * with the outcome and remove its buttons, so nobody can press them any more. Nobody is pinged.
 * Embeds and attachments are left alone unless `opts.embeds` is given.
 * Returns false when the message cannot be edited any more (SETTLE_GONE_CODES): deleted, in an archived or locked
 * thread, or the bot lost access. A lost permission is a setup problem too, so log a false rather than ignore it.
 * Other errors throw, including editing another user's message (a wrong id).
 */
export async function settleMessage(
  channel: { messages: { edit(id: string, options: MessageEditOptions): Promise<unknown> } },
  messageId: string,
  content: string,
  opts: SettleOptions = {},
): Promise<boolean> {
  try {
    await channel.messages.edit(messageId, { ...settleBody(content, opts), allowedMentions: NO_MENTIONS } as MessageEditOptions);
    return true;
  } catch (err) {
    if (hasDiscordCode(err, ...SETTLE_GONE_CODES)) return false;
    throw err;
  }
}
