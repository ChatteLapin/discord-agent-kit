"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startProgress = startProgress;
exports.createSteps = createSteps;
const components_js_1 = require("./components.js");
const mentions_js_1 = require("./mentions.js");
const reactions_js_1 = require("./reactions.js");
const text_js_1 = require("./text.js");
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
async function startProgress(message, opts) {
    const reaction = opts.reaction === undefined ? '⏳' : opts.reaction;
    const failReaction = opts.failReaction === undefined ? '❌' : opts.failReaction;
    const successReaction = opts.successReaction ?? null;
    const mentions = opts.allowedMentions ?? mentions_js_1.NO_MENTIONS;
    const v2Mode = opts.componentsV2 === true;
    // A message sent with Components V2 must stay V2 on every edit; plain content is not allowed then.
    const textBody = (t) => v2Mode
        ? { flags: components_js_1.IS_COMPONENTS_V2, components: [(0, components_js_1.textContainer)(t)], allowedMentions: mentions }
        : { content: t, allowedMentions: mentions };
    if (reaction)
        await (0, reactions_js_1.reactSafely)(message, reaction);
    let reply;
    try {
        reply = await message.reply(textBody(opts.text));
    }
    catch (err) {
        // The first reply failed: take the reaction back off so the message does not look busy forever.
        if (reaction)
            await (0, reactions_js_1.removeOwnReaction)(message, reaction);
        throw err;
    }
    let finished = false;
    const edit = async (body) => {
        try {
            await reply.edit(body);
            return true;
        }
        catch {
            return false;
        }
    };
    // Text into the progress reply, with the rest as replies when overflow is "reply". True when the reply was updated.
    const editText = async (t, o) => {
        if (o?.overflow !== 'reply')
            return edit(textBody(t));
        const parts = (0, text_js_1.splitForDiscord)(t, o.split);
        if (parts.length <= 1)
            return edit(textBody(t));
        // If the first piece did not go in, sending the rest would leave a result without its start.
        if (!(await edit(textBody(parts[0]))))
            return false;
        for (const part of parts.slice(1)) {
            try {
                await reply.reply({ ...textBody(part), allowedMentions: mentions_js_1.NO_MENTIONS });
            }
            catch (err) {
                try {
                    o.onOverflowError?.(err);
                }
                catch {
                    // ignore a failing logger
                }
                break;
            }
        }
        return true;
    };
    const finish = async () => {
        if (reaction)
            await (0, reactions_js_1.removeOwnReaction)(message, reaction);
    };
    return {
        reply,
        get finished() {
            return finished;
        },
        async update(t) {
            if (finished)
                return false;
            return edit(textBody(t));
        },
        async done(result, doneOpts) {
            if (finished)
                return false;
            finished = true; // set first, so a late update() cannot overwrite the result
            let ok = typeof result === 'string' ? await editText(result, doneOpts) : await edit((0, components_js_1.withMentions)(result, mentions));
            if (!ok && doneOpts?.fallbackText !== undefined)
                ok = await editText(doneOpts.fallbackText, doneOpts);
            await finish();
            if (ok && successReaction)
                await (0, reactions_js_1.reactSafely)(message, successReaction);
            return ok;
        },
        async fail(t, failOpts) {
            if (finished)
                return false;
            finished = true;
            const ok = await editText(t, failOpts);
            await finish();
            if (failReaction)
                await (0, reactions_js_1.reactSafely)(message, failReaction);
            return ok;
        },
        mark(emoji) {
            return (0, reactions_js_1.reactSafely)(message, emoji);
        },
    };
}
const DEFAULT_ICONS = { todo: '⬜', doing: '⏳', done: '✅', fail: '⚠️', skip: '➖' };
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
function createSteps(title, labels, render, opts = {}) {
    const now = opts.now ?? Date.now;
    const gap = opts.minIntervalMs ?? 1200;
    const icons = { ...DEFAULT_ICONS, ...opts.icons };
    const formatDuration = opts.formatDuration === undefined ? (ms) => `${Math.round(ms / 1000)} s` : opts.formatDuration;
    const steps = labels.map(label => ({ label, state: 'todo' }));
    let head = title;
    let lastAt = -Infinity;
    let timer = null;
    let inflight = Promise.resolve();
    let dirty = false;
    let closed = false;
    const line = (s) => {
        const time = formatDuration && s.ms !== undefined && s.ms >= 1000 && s.state !== 'todo' ? formatDuration(s.ms) : '';
        const extra = [s.note, time].filter(Boolean).join(', ');
        return `${icons[s.state]} ${s.label}${extra ? ` (${extra})` : ''}`;
    };
    const focused = (s) => s.state === 'doing' || s.state === 'fail';
    const text = () => {
        // "-# " only works at the start of a line, so each step gets its own prefix
        const dim = opts.dimOthers === true && steps.some(focused);
        return [head, ...steps.map(s => (dim && !focused(s) ? `-# ${line(s)}` : line(s)))].join('\n');
    };
    const draw = () => {
        if (closed)
            return inflight;
        dirty = false;
        lastAt = now();
        const body = text();
        inflight = inflight.then(() => render(body)).catch(err => {
            try {
                opts.onRenderError?.(err);
            }
            catch {
                // a failing logger does not stop the drawing
            }
        });
        return inflight;
    };
    const schedule = () => {
        if (closed)
            return;
        dirty = true;
        if (timer)
            return;
        const wait = lastAt + gap - now();
        if (wait <= 0) {
            void draw();
            return;
        }
        timer = setTimeout(() => {
            timer = null;
            if (dirty)
                void draw();
        }, wait);
    };
    const at = (i) => steps[i] ?? null;
    const end = (s, state, note) => {
        s.state = state;
        if (note !== undefined)
            s.note = note;
        if (s.startedAt !== undefined && state !== 'skip')
            s.ms = now() - s.startedAt;
    };
    return {
        start(i, note) {
            const s = at(i);
            if (!s)
                return;
            steps.forEach((o, k) => {
                if (k !== i && o.state === 'doing')
                    end(o, 'done');
            });
            s.state = 'doing';
            s.startedAt = now();
            s.note = note;
            schedule();
        },
        note(i, note) {
            const s = at(i);
            if (!s)
                return;
            s.note = note;
            schedule();
        },
        done(i, note) {
            const s = at(i);
            if (!s)
                return;
            end(s, 'done', note);
            schedule();
        },
        fail(i, note) {
            const s = at(i);
            if (!s)
                return;
            end(s, 'fail', note);
            schedule();
        },
        skip(i, note) {
            const s = at(i);
            if (!s)
                return;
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
            if (dirty)
                await draw();
            else
                await inflight;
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
