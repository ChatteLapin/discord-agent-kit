/**
 * Small helpers for discord.js bots.
 *
 * - startProgress: reply to a message right away, update that reply while work runs,
 *   then replace it with the result (or a failure notice). Manages a "working" reaction.
 * - removeOwnReaction: remove only the reaction this bot added.
 * - splitForDiscord / replyInChunks: send long text in pieces, split at line breaks.
 * - Components V2 helpers.
 *
 * discord.js is used for types only (no runtime import), so this module adds no
 * runtime dependency of its own. Replies never ping anyone by default.
 */
import type { Message, MessageEditOptions } from 'discord.js';
/** MessageFlags.IsComponentsV2 (1 << 15). */
export declare const IS_COMPONENTS_V2: number;
/** Wrap a raw Components V2 object so discord.js serializes it as-is. */
export declare function v2<T extends object>(obj: T): T & {
    toJSON(): T;
};
/** A Container (type 17) holding one Text Display (type 10). */
export declare function textContainer(text: string): {
    type: number;
    components: {
        type: number;
        content: string;
    }[];
} & {
    toJSON(): {
        type: number;
        components: {
            type: number;
            content: string;
        }[];
    };
};
/** Mentions off: replies and edits never ping users, roles or @everyone unless the caller opts in. */
export declare const NO_MENTIONS: {
    parse: never[];
    repliedUser: boolean;
};
/** Remove a reaction this bot added to the message. Errors are ignored. */
export declare function removeOwnReaction(message: Message, emoji: string): Promise<void>;
/** Discord's hard limit is 2000 characters; stay a little below it. */
export declare const DISCORD_CHUNK = 1900;
/**
 * Split text into pieces of at most `limit` characters, at line breaks where possible.
 * A single line longer than `limit` is cut inside the line. Always returns at least one piece.
 */
export declare function splitForDiscord(text: string, limit?: number): string[];
/** Reply with long text, one reply per piece. Mentions are off. Returns the sent messages. */
export declare function replyInChunks(message: Message, text: string, limit?: number): Promise<Message[]>;
export interface ProgressOptions {
    /** First text shown in the reply, e.g. "Reading the image…". */
    text: string;
    /** Reaction added to the original message while working. Default "⏳"; null for none. */
    reaction?: string | null;
    /** Reaction added to the original message on failure. Default "❌"; null for none. */
    failReaction?: string | null;
    /** Show texts as a Components V2 container instead of plain content. Default false. */
    componentsV2?: boolean;
}
export interface DoneOptions {
    /**
     * Plain text to fall back to when the full result cannot be applied
     * (for example, an edit with attachments or components is rejected).
     */
    fallbackText?: string;
}
export interface Progress {
    /** The bot's reply that is being updated. */
    readonly reply: Message;
    /** True once done() or fail() has run. Later calls do nothing. */
    readonly finished: boolean;
    /** Replace the reply's text with a progress note. Best effort: returns false if the edit failed. */
    update(text: string): Promise<boolean>;
    /** Replace the reply with the result (text or full edit options) and remove the working reaction. */
    done(result: string | MessageEditOptions, opts?: DoneOptions): Promise<boolean>;
    /** Replace the reply with a failure notice, remove the working reaction and add the failure reaction. */
    fail(text: string): Promise<boolean>;
}
/**
 * Reply to `message` immediately, then update that reply as the work goes on.
 *
 * ```ts
 * const p = await startProgress(message, { text: 'Reading the image…' });
 * try {
 *   await p.update('Retrying…');
 *   await p.done({ content: 'Done', files: [chart] }, { fallbackText: 'Done (chart unavailable)' });
 * } catch (err) {
 *   await p.fail('Could not read the image.');
 * }
 * ```
 */
export declare function startProgress(message: Message, opts: ProgressOptions): Promise<Progress>;
