import { EPHEMERAL, IS_COMPONENTS_V2, addFlag, hasFlag, textContainer, withMentions } from './components.js';
import { DiscordErrorCode, hasDiscordCode } from './errors.js';
import { NO_MENTIONS } from './mentions.js';
import { DISCORD_LIMITS as L, clip } from './text.js';
/**
 * Build a custom ID from a prefix and parts: `customId('vote', pollId, 'yes')` → `"vote:123:yes"`.
 * Throws when a part contains the separator or the result is longer than 100 characters.
 */
export function customId(prefix, ...parts) {
    const all = [prefix, ...parts.map(String)];
    for (const p of all)
        if (p.includes(':'))
            throw new RangeError(`custom ID part contains ":": ${p}`);
    const id = all.join(':');
    if (id.length > L.customId)
        throw new RangeError(`custom ID is longer than ${L.customId}: ${id}`);
    return id;
}
/** The parts after the prefix, or null when the ID does not start with `prefix:` (or equal `prefix`). */
export function parseCustomId(id, prefix) {
    if (id === prefix)
        return [];
    if (!id.startsWith(prefix + ':'))
        return null;
    return id.slice(prefix.length + 1).split(':');
}
/**
 * Answer an interaction whatever state it is in: reply, or follow up when it was already
 * replied to or deferred. Ephemeral by default, mentions off. Never throws: returns false when
 * Discord refused (an expired interaction, say).
 *
 * Note: after a public deferReply(), Discord uses the first follow-up to replace the "thinking…" message,
 * and its visibility was fixed by the defer — that answer is public even with ephemeral set.
 */
export async function replySafely(interaction, payload, opts = {}) {
    const body = withMentions(typeof payload === 'string' ? { content: payload } : { ...payload }, NO_MENTIONS);
    if (opts.ephemeral ?? true)
        body.flags = addFlag(body.flags, EPHEMERAL);
    try {
        if (interaction.replied || interaction.deferred)
            await interaction.followUp(body);
        else
            await interaction.reply(body);
        return true;
    }
    catch {
        return false;
    }
}
/** True for errors that only mean "this interaction can no longer be answered". */
export function isExpiredInteraction(err) {
    return hasDiscordCode(err, DiscordErrorCode.UnknownInteraction, DiscordErrorCode.InteractionAlreadyAcknowledged);
}
function byPrefix(table, id) {
    if (!table)
        return undefined;
    let best;
    for (const prefix of Object.keys(table)) {
        if (id.startsWith(prefix) && (best === undefined || prefix.length > best.length))
            best = prefix;
    }
    return best === undefined ? undefined : table[best];
}
/**
 * One handler for `client.on('interactionCreate', …)` that dispatches by command name or custom ID prefix,
 * and answers with an ephemeral error message when a handler throws.
 */
export function createInteractionRouter(opts) {
    const errorText = opts.errorText === undefined ? 'Something went wrong.' : opts.errorText;
    return async (interaction) => {
        const i = interaction;
        let handler;
        if (interaction.isChatInputCommand())
            handler = opts.commands?.[interaction.commandName];
        else if (interaction.isAutocomplete())
            handler = opts.autocomplete?.[interaction.commandName];
        else if (interaction.isContextMenuCommand())
            handler = opts.contextMenus?.[interaction.commandName];
        else if (interaction.isButton())
            handler = byPrefix(opts.buttons, interaction.customId);
        else if (interaction.isAnySelectMenu())
            handler = byPrefix(opts.selects, interaction.customId);
        else if (interaction.isModalSubmit())
            handler = byPrefix(opts.modals, interaction.customId);
        if (!handler) {
            opts.onUnhandled?.(interaction);
            return;
        }
        try {
            await handler(interaction);
        }
        catch (err) {
            if (isExpiredInteraction(err))
                return;
            opts.onError?.(err, interaction);
            if (errorText !== null && !interaction.isAutocomplete() && 'reply' in i) {
                await replySafely(interaction, errorText);
            }
        }
    };
}
/**
 * The buttons and select menus of a Components V2 message as action rows, wherever they sit:
 * at the top, inside a container, or beside a section's text (those are gathered into rows of their own).
 */
function rowsOf(components) {
    const rows = [];
    let beside = [];
    const flush = () => {
        if (beside.length > 0)
            rows.push({ type: 1, components: beside });
        beside = [];
    };
    const walk = (parts) => {
        for (const part of parts) {
            const type = part.type ?? part.data?.type;
            if (type === 1) {
                flush();
                rows.push(part);
            }
            else if (type === 17)
                walk(part.components ?? []);
            else if (type === 9) {
                const extra = part.accessory;
                if (!extra || (extra.type ?? extra.data?.type) !== 2)
                    continue; // a picture, not a button
                beside.push(extra.toJSON ? extra.toJSON() : extra);
                if (beside.length === L.buttonsPerRow)
                    flush();
            }
        }
    };
    walk(components);
    flush();
    return rows;
}
/**
 * Handle a button or select menu on one of the bot's messages, robustly:
 * acknowledge it (a refusal is tolerated), remove the components and show busyText, run the work,
 * then show the result. On failure, show errorText and put the original components back.
 * If the busy text cannot be shown, the work still runs (the components may stay pressable meanwhile).
 *
 * Results are shown by editing the bot's message directly rather than through the interaction token,
 * so they appear even when Discord refused the acknowledgement or the token expired. Ephemeral messages
 * cannot be edited that way, so for them the interaction (editReply) is used.
 * On a Components V2 message, texts are shown in a container, and "the original components" are its buttons
 * and select menus, in action rows below that container (also those that were inside a container or a section). Preventing double work (pressing again after a failure) is up to run().
 */
export async function handleComponent(interaction, opts) {
    const message = interaction.message;
    const original = message.components;
    const ephemeral = hasFlag(message.flags, EPHEMERAL);
    const isV2 = hasFlag(message.flags, IS_COMPONENTS_V2);
    const originalRows = isV2 ? rowsOf(original) : [];
    const send = (body) => ephemeral
        ? interaction.editReply(body)
        : message.edit(body);
    /** components: rows to show, or 'original' to restore the message's own components. */
    const edit = (content, components) => {
        if (!isV2) {
            return send({ content: clip(content, L.content), components: components === 'original' ? original : components, allowedMentions: NO_MENTIONS });
        }
        const rows = components === 'original' ? originalRows : components;
        return send({ flags: IS_COMPONENTS_V2, components: [textContainer(content), ...rows], allowedMentions: NO_MENTIONS });
    };
    const t0 = Date.now();
    try {
        await interaction.deferUpdate();
        opts.onDeferred?.(Date.now() - t0);
    }
    catch (err) {
        opts.onDeferError?.(err);
    }
    try {
        // A refused acknowledgement also refuses this edit on an ephemeral message. The work matters more.
        await edit(opts.busyText ?? '⏳ Working…', []).catch(() => undefined);
        const result = await opts.run();
        const c = result.components ?? 'clear';
        await edit(result.text, c === 'keep' ? 'original' : c === 'clear' ? [] : c);
        return 'done';
    }
    catch (err) {
        opts.onError?.(err);
        const t = typeof opts.errorText === 'function' ? opts.errorText(err) : opts.errorText;
        await edit(t, 'original').catch(() => undefined);
        return 'failed';
    }
}
/**
 * Show a modal with text fields and wait for the same user to submit it.
 * Returns the submit interaction and the values by field ID, or null on timeout.
 * The modal's custom ID is unique per call, so two open modals never mix.
 */
export async function promptModal(interaction, opts) {
    const modalId = `modal:${interaction.id}`;
    await interaction.showModal({
        title: clip(opts.title, L.modalTitle),
        custom_id: modalId,
        components: opts.fields.slice(0, 5).map(f => ({
            type: 1,
            components: [
                {
                    type: 4,
                    custom_id: f.id,
                    label: clip(f.label, L.textInputLabel),
                    style: f.style === 'paragraph' ? 2 : 1,
                    required: f.required ?? true,
                    ...(f.placeholder !== undefined ? { placeholder: clip(f.placeholder, 100) } : {}),
                    ...(f.value !== undefined ? { value: clip(f.value, L.textInputValue, { ellipsis: '' }) } : {}),
                    ...(f.minLength !== undefined ? { min_length: f.minLength } : {}),
                    ...(f.maxLength !== undefined ? { max_length: f.maxLength } : {}),
                },
            ],
        })),
    });
    try {
        const submit = await interaction.awaitModalSubmit({
            filter: s => s.customId === modalId && s.user.id === interaction.user.id,
            time: opts.timeMs ?? 5 * 60_000,
        });
        const values = {};
        for (const f of opts.fields.slice(0, 5)) {
            try {
                values[f.id] = submit.fields.getTextInputValue(f.id);
            }
            catch {
                values[f.id] = '';
            }
        }
        return { submit, values };
    }
    catch {
        return null;
    }
}
/** Command availability everywhere: server installs and user installs, in servers, the bot's DMs and other DMs. */
export const EVERYWHERE = { integration_types: [0, 1], contexts: [0, 1, 2] };
/**
 * Register slash commands with Discord (replaces the existing set).
 * `rest` is a discord.js REST instance with its token set. Pass `guildId` for instant server-only commands.
 */
export async function registerCommands(rest, opts) {
    const route = opts.guildId
        ? `/applications/${opts.applicationId}/guilds/${opts.guildId}/commands`
        : `/applications/${opts.applicationId}/commands`;
    const body = opts.commands.map(c => (typeof c === 'object' && c !== null && 'toJSON' in c ? c.toJSON() : c));
    await rest.put(route, { body });
}
