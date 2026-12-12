/** MessageFlags.IsComponentsV2 (1 << 15). */
export const IS_COMPONENTS_V2 = 1 << 15;
/** Wrap a raw Components V2 object so discord.js serializes it as-is. */
export function v2(obj) {
    return { ...obj, toJSON: () => obj };
}
/** A Container (type 17) holding one Text Display (type 10). */
export function textContainer(text) {
    return v2({ type: 17, components: [{ type: 10, content: text }] });
}
/** Mentions off: replies and edits never ping users, roles or @everyone unless the caller opts in. */
export const NO_MENTIONS = { parse: [], repliedUser: false };
/** Remove a reaction this bot added to the message. Errors are ignored. */
export async function removeOwnReaction(message, emoji) {
    try {
        const me = message.client.user?.id;
        const reaction = message.reactions.cache.get(emoji);
        if (me && reaction)
            await reaction.users.remove(me);
    }
    catch {
        /* best effort */
    }
}
/** Discord's hard limit is 2000 characters; stay a little below it. */
export const DISCORD_CHUNK = 1900;
/**
 * Split text into pieces of at most `limit` characters, at line breaks where possible.
 * A single line longer than `limit` is cut inside the line. Always returns at least one piece.
 */
export function splitForDiscord(text, limit = DISCORD_CHUNK) {
    if (!Number.isInteger(limit) || limit < 1)
        throw new RangeError('limit must be a positive integer');
    const chunks = [];
    let current = '';
    for (const rawLine of text.split('\n')) {
        let line = rawLine;
        while (line.length > limit) {
            if (current) {
                chunks.push(current);
                current = '';
            }
            // Do not cut a surrogate pair (emoji and other characters outside the BMP) in half.
            const code = line.charCodeAt(limit - 1);
            const cut = limit > 1 && code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit;
            chunks.push(line.slice(0, cut));
            line = line.slice(cut);
        }
        const candidate = current ? `${current}\n${line}` : line;
        if (candidate.length > limit) {
            chunks.push(current);
            current = line;
        }
        else {
            current = candidate;
        }
    }
    if (current || chunks.length === 0)
        chunks.push(current);
    return chunks;
}
/** Reply with long text, one reply per piece. Mentions are off. Returns the sent messages. */
export async function replyInChunks(message, text, limit = DISCORD_CHUNK) {
    const sent = [];
    for (const chunk of splitForDiscord(text, limit)) {
        sent.push(await message.reply({ content: chunk, allowedMentions: NO_MENTIONS }));
    }
    return sent;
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
export async function startProgress(message, opts) {
    const reaction = opts.reaction === undefined ? '⏳' : opts.reaction;
    const failReaction = opts.failReaction === undefined ? '❌' : opts.failReaction;
    const v2Mode = opts.componentsV2 === true;
    // A message sent with Components V2 must stay V2 on every edit; plain content is not allowed then.
    const textBody = (text) => v2Mode
        ? { flags: IS_COMPONENTS_V2, components: [textContainer(text)], allowedMentions: NO_MENTIONS }
        : { content: text, allowedMentions: NO_MENTIONS };
    if (reaction)
        await message.react(reaction).catch(() => undefined);
    const reply = await message.reply(textBody(opts.text));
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
    const finish = async () => {
        if (reaction)
            await removeOwnReaction(message, reaction);
    };
    return {
        reply,
        get finished() {
            return finished;
        },
        async update(text) {
            if (finished)
                return false;
            return edit(textBody(text));
        },
        async done(result, doneOpts) {
            if (finished)
                return false;
            finished = true; // set first, so a late update() cannot overwrite the result
            const body = typeof result === 'string' ? textBody(result) : { allowedMentions: NO_MENTIONS, ...result };
            let ok = await edit(body);
            if (!ok && doneOpts?.fallbackText !== undefined)
                ok = await edit(textBody(doneOpts.fallbackText));
            await finish();
            return ok;
        },
        async fail(text) {
            if (finished)
                return false;
            finished = true;
            const ok = await edit(textBody(text));
            await finish();
            if (failReaction)
                await message.react(failReaction).catch(() => undefined);
            return ok;
        },
    };
}
