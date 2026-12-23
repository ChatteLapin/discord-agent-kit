/** Showing that work is under way: a reply that is updated, and a step list. */
import type { Message, MessageEditOptions, MessageReplyOptions } from 'discord.js';
import { IS_COMPONENTS_V2, textContainer, withMentions } from './components.js';
import { NO_MENTIONS } from './mentions.js';
import { reactSafely, removeOwnReaction } from './reactions.js';
import { splitForDiscord, type SplitOptions } from './text.js';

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
export async function startProgress(message: Message, opts: ProgressOptions): Promise<Progress> {
  const reaction = opts.reaction === undefined ? '⏳' : opts.reaction;
  const failReaction = opts.failReaction === undefined ? '❌' : opts.failReaction;
  const successReaction = opts.successReaction ?? null;
  const mentions = opts.allowedMentions ?? NO_MENTIONS;
  const v2Mode = opts.componentsV2 === true;

  // A message sent with Components V2 must stay V2 on every edit; plain content is not allowed then.
  const textBody = (t: string): MessageEditOptions =>
    v2Mode
      ? ({ flags: IS_COMPONENTS_V2, components: [textContainer(t)], allowedMentions: mentions } as unknown as MessageEditOptions)
      : ({ content: t, allowedMentions: mentions } as MessageEditOptions);

  if (reaction) await reactSafely(message, reaction);
  let reply: Message;
  try {
    reply = await message.reply(textBody(opts.text) as MessageReplyOptions);
  } catch (err) {
    // The first reply failed: take the reaction back off so the message does not look busy forever.
    if (reaction) await removeOwnReaction(message, reaction);
    throw err;
  }

  let finished = false;
  const edit = async (body: MessageEditOptions): Promise<boolean> => {
    try {
      await reply.edit(body);
      return true;
    } catch {
      return false;
    }
  };
  // Text into the progress reply, with the rest as replies when overflow is "reply". True when the reply was updated.
  const editText = async (t: string, o?: OverflowOptions): Promise<boolean> => {
    if (o?.overflow !== 'reply') return edit(textBody(t));
    const parts = splitForDiscord(t, o.split);
    if (parts.length <= 1) return edit(textBody(t));
    // If the first piece did not go in, sending the rest would leave a result without its start.
    if (!(await edit(textBody(parts[0]!)))) return false;
    for (const part of parts.slice(1)) {
      try {
        await reply.reply({ ...textBody(part), allowedMentions: NO_MENTIONS } as MessageReplyOptions);
      } catch (err) {
        try {
          o.onOverflowError?.(err);
        } catch {
          // ignore a failing logger
        }
        break;
      }
    }
    return true;
  };
  const finish = async (): Promise<void> => {
    if (reaction) await removeOwnReaction(message, reaction);
  };

  return {
    reply,
    get finished() {
      return finished;
    },
    async update(t) {
      if (finished) return false;
      return edit(textBody(t));
    },
    async done(result, doneOpts) {
      if (finished) return false;
      finished = true; // set first, so a late update() cannot overwrite the result
      let ok = typeof result === 'string' ? await editText(result, doneOpts) : await edit(withMentions(result, mentions));
      if (!ok && doneOpts?.fallbackText !== undefined) ok = await editText(doneOpts.fallbackText, doneOpts);
      await finish();
      if (ok && successReaction) await reactSafely(message, successReaction);
      return ok;
    },
    async fail(t, failOpts) {
      if (finished) return false;
      finished = true;
      const ok = await editText(t, failOpts);
      await finish();
      if (failReaction) await reactSafely(message, failReaction);
      return ok;
    },
    mark(emoji) {
      return reactSafely(message, emoji);
    },
  };
}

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

interface Step {
  label: string;
  state: StepState;
  note?: string | undefined;
  startedAt?: number;
  ms?: number;
}

const DEFAULT_ICONS: Record<StepState, string> = { todo: '⬜', doing: '⏳', done: '✅', fail: '⚠️', skip: '➖' };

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
export function createSteps(title: string, labels: string[], render: (text: string) => Promise<unknown>, opts: StepsOptions = {}): Steps {
  const now = opts.now ?? Date.now;
  const gap = opts.minIntervalMs ?? 1200;
  const icons = { ...DEFAULT_ICONS, ...opts.icons };
  const formatDuration = opts.formatDuration === undefined ? (ms: number) => `${Math.round(ms / 1000)} s` : opts.formatDuration;
  const steps: Step[] = labels.map(label => ({ label, state: 'todo' }));
  let head = title;
  let lastAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<unknown> = Promise.resolve();
  let dirty = false;
  let closed = false;

  const line = (s: Step) => {
    const time = formatDuration && s.ms !== undefined && s.ms >= 1000 && s.state !== 'todo' ? formatDuration(s.ms) : '';
    const extra = [s.note, time].filter(Boolean).join(', ');
    return `${icons[s.state]} ${s.label}${extra ? ` (${extra})` : ''}`;
  };
  const focused = (s: Step) => s.state === 'doing' || s.state === 'fail';
  const text = () => {
    // "-# " only works at the start of a line, so each step gets its own prefix
    const dim = opts.dimOthers === true && steps.some(focused);
    return [head, ...steps.map(s => (dim && !focused(s) ? `-# ${line(s)}` : line(s)))].join('\n');
  };

  const draw = () => {
    if (closed) return inflight;
    dirty = false;
    lastAt = now();
    const body = text();
    inflight = inflight.then(() => render(body)).catch(err => {
      try {
        opts.onRenderError?.(err);
      } catch {
        // a failing logger does not stop the drawing
      }
    });
    return inflight;
  };
  const schedule = () => {
    if (closed) return;
    dirty = true;
    if (timer) return;
    const wait = lastAt + gap - now();
    if (wait <= 0) {
      void draw();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (dirty) void draw();
    }, wait);
  };
  const at = (i: number) => steps[i] ?? null;
  const end = (s: Step, state: StepState, note?: string) => {
    s.state = state;
    if (note !== undefined) s.note = note;
    if (s.startedAt !== undefined && state !== 'skip') s.ms = now() - s.startedAt;
  };

  return {
    start(i, note) {
      const s = at(i);
      if (!s) return;
      steps.forEach((o, k) => {
        if (k !== i && o.state === 'doing') end(o, 'done');
      });
      s.state = 'doing';
      s.startedAt = now();
      s.note = note;
      schedule();
    },
    note(i, note) {
      const s = at(i);
      if (!s) return;
      s.note = note;
      schedule();
    },
    done(i, note) {
      const s = at(i);
      if (!s) return;
      end(s, 'done', note);
      schedule();
    },
    fail(i, note) {
      const s = at(i);
      if (!s) return;
      end(s, 'fail', note);
      schedule();
    },
    skip(i, note) {
      const s = at(i);
      if (!s) return;
      end(s, 'skip', note);
      schedule();
    },
    title(t) {
      head = t;
      schedule();
    },
    text,
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (dirty) await draw();
      else await inflight;
    },
    async close() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      closed = true;
      await inflight;
    },
  };
}
