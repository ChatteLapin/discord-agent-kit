/** Showing that work is under way: a reply that is updated, and a step list. */
import type { Message, MessageEditOptions, MessageReplyOptions } from 'discord.js';
import { type SplitOptions } from './text.js';
export interface ProgressOptions {
    /** First text shown in the reply, e.g. "Reading the image…". */
    text: string;
    /** Reaction added to the original message while working. Default "⏳"; null for none. */
    reaction?: string | null;
    /** Reaction added to the original message once done() has shown the result. Default none. */
    successReaction?: string | null;
    /** Reaction added to the original message on failure. Default "❌"; null for none. */
    failReaction?: string | null;
    /** Show texts as a Components V2 container instead of plain content. Default false. */
    componentsV2?: boolean;
    /** Mention settings for the reply and its edits. Default: nobody is pinged. */
    allowedMentions?: MessageReplyOptions['allowedMentions'];
}
export interface OverflowOptions {
    /**
     * For text results longer than one message: "reply" splits the text, puts the first piece in the progress
     * reply and sends the rest as replies to it. The continuation replies ping nobody, whatever allowedMentions says
     * (a mention in the first piece is not repeated). Default: no splitting: an overlong
     * edit fails and returns false (with `componentsV2`, the text is cut to 4000 characters instead).
     */
    overflow?: 'reply';
    /** How the text is split when overflow is "reply". Default: splitForDiscord's defaults. */
    split?: SplitOptions;
    /**
     * Called when a continuation piece could not be sent. No further pieces are sent and the call still
     * returns true (the progress reply itself was updated), so retrying cannot post the result twice.
     */
    onOverflowError?: (err: unknown) => void;
}
export interface DoneOptions extends OverflowOptions {
    /**
     * Plain text to fall back to when the full result cannot be applied
     * (for example, an edit with attachments or components is rejected).
     */
    fallbackText?: string;
}
export interface Progress {
    /** The bot's reply that is being updated. */
    readonly reply: Message;
    /** True once done() or fail() has run. Later calls to update/done/fail do nothing. */
    readonly finished: boolean;
    /** Replace the reply's text with a progress note. Best effort: returns false if the edit failed. */
    update(text: string): Promise<boolean>;
    /**
     * Replace the reply with the result (text or full edit options) and remove the working reaction.
     * Returns false when the result could not be shown; the success reaction is not added then.
     */
    done(result: string | MessageEditOptions, opts?: DoneOptions): Promise<boolean>;
    /** Replace the reply with a failure notice, remove the working reaction and add the failure reaction. */
    fail(text: string, opts?: OverflowOptions): Promise<boolean>;
    /** Add a reaction to the original message at any time, even after finishing (errors ignored). */
    mark(emoji: string): Promise<boolean>;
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
export type StepState = 'todo' | 'doing' | 'done' | 'fail' | 'skip';
export interface StepsOptions {
    /** Icons per state. Default ⬜ ⏳ ✅ ⚠️ ➖. */
    icons?: Partial<Record<StepState, string>>;
    /** How a step's duration is shown, or null to hide it. Default "12 s" (from one second up). */
    formatDuration?: ((ms: number) => string) | null;
    /**
     * Draw the steps that are not the focus in Discord's small grey text (`-# `), so the step in progress
     * stands out. The focus is every step in progress or failed; while there is none (before the first
     * start, or once all steps are finished without a failure), nothing is dimmed. The heading is never dimmed.
     * Default false.
     */
    dimOthers?: boolean;
    /** Minimum time between two renders, in ms. Default 1200 (Discord allows about 5 edits per 5 seconds). */
    minIntervalMs?: number;
    /** Called when render fails. The work goes on. */
    onRenderError?: (err: unknown) => void;
    /** Clock, for tests. */
    now?: () => number;
}
export interface Steps {
    /** Start step i (a step still in progress is marked done). */
    start(i: number, note?: string): void;
    /** A short note next to a step ("12 / 40"). */
    note(i: number, note: string): void;
    done(i: number, note?: string): void;
    fail(i: number, note?: string): void;
    skip(i: number, note?: string): void;
    /** Replace the heading. */
    title(title: string): void;
    /** The current text. */
    text(): string;
    /** Render pending changes now and wait. Call before showing the final result, so an old state cannot overwrite it. */
    flush(): Promise<void>;
    /** Stop rendering (after the final result is shown, so a late render cannot overwrite it). */
    close(): Promise<void>;
}
/**
 * A heading and a list of steps, rendered to one message as they change:
 *
 *     Reading your records…
 *     ✅ Check the account (1 s)
 *     ⏳ Read characters (12 / 40)
 *     ⬜ Draw the chart
 *
 * `render` does the drawing (`reply.edit`, `interaction.editReply`, …). Changes closer together than
 * minIntervalMs are drawn once. A failed render is reported to onRenderError and does not stop the work.
 */
export declare function createSteps(title: string, labels: string[], render: (text: string) => Promise<unknown>, opts?: StepsOptions): Steps;
