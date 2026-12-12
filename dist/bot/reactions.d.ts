/** Reactions added by the bot itself. */
import type { Message } from 'discord.js';
type ReactionMessage = Pick<Message, 'client' | 'reactions'>;
/** Remove a reaction this bot added to the message. Errors are ignored. */
export declare function removeOwnReaction(message: ReactionMessage, emoji: string): Promise<void>;
/** Add a reaction, ignoring errors (missing permission, deleted message). Returns whether it worked. */
export declare function reactSafely(message: Pick<Message, 'react'>, emoji: string): Promise<boolean>;
/** True when this bot has reacted with `emoji` (from the cache; a "done" marker, for example). */
export declare function hasOwnReaction(message: ReactionMessage, emoji: string): boolean;
/**
 * Fetch the full reaction and message when discord.js delivered partial ones
 * (reactions on messages from before the bot started). Returns false when they cannot be fetched.
 */
export declare function resolvePartials(reaction: {
    partial: boolean;
    fetch(): Promise<unknown>;
    message: {
        partial: boolean;
        fetch(): Promise<unknown>;
    };
}): Promise<boolean>;
export {};
