/** Reactions added by the bot itself. */
import type { Message } from 'discord.js';

type ReactionMessage = Pick<Message, 'client' | 'reactions'>;

/** The cache key of a reaction: the ID for a custom emoji (`<:name:id>`, `<a:name:id>`, `name:id`), else the emoji. */
function reactionKey(emoji: string): string {
  return /^<?(?:a?:)?\w+:(\d{17,20})>?$/.exec(emoji)?.[1] ?? emoji;
}

/** Remove a reaction this bot added to the message. Errors are ignored. */
export async function removeOwnReaction(message: ReactionMessage, emoji: string): Promise<void> {
  try {
    const me = message.client.user?.id;
    const reaction = message.reactions.cache.get(reactionKey(emoji));
    if (me && reaction) await reaction.users.remove(me);
  } catch {
    /* best effort */
  }
}

/** Add a reaction, ignoring errors (missing permission, deleted message). Returns whether it worked. */
export async function reactSafely(message: Pick<Message, 'react'>, emoji: string): Promise<boolean> {
  try {
    await message.react(emoji);
    return true;
  } catch {
    return false;
  }
}

/** True when this bot has reacted with `emoji` (from the cache; a "done" marker, for example). */
export function hasOwnReaction(message: ReactionMessage, emoji: string): boolean {
  const reaction = message.reactions.cache.get(reactionKey(emoji)) as { me?: boolean } | undefined;
  return reaction?.me === true;
}

/**
 * Fetch the full reaction and message when discord.js delivered partial ones
 * (reactions on messages from before the bot started). Returns false when they cannot be fetched.
 */
export async function resolvePartials(reaction: {
  partial: boolean;
  fetch(): Promise<unknown>;
  message: { partial: boolean; fetch(): Promise<unknown> };
}): Promise<boolean> {
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
    return true;
  } catch {
    return false;
  }
}
