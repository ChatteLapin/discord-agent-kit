"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EVERYWHERE = void 0;
exports.customId = customId;
exports.parseCustomId = parseCustomId;
exports.replySafely = replySafely;
exports.answerInChunks = answerInChunks;
exports.isExpiredInteraction = isExpiredInteraction;
exports.createInteractionRouter = createInteractionRouter;
exports.handleComponent = handleComponent;
exports.promptModal = promptModal;
exports.registerCommands = registerCommands;
exports.addCommands = addCommands;
const components_js_1 = require("./components.js");
const errors_js_1 = require("./errors.js");
const mentions_js_1 = require("./mentions.js");
const text_js_1 = require("./text.js");
/**
 * Build a custom ID from a prefix and parts: `customId('vote', pollId, 'yes')` → `"vote:123:yes"`.
 * Throws when a part contains the separator or the result is longer than 100 characters.
 */
function customId(prefix, ...parts) {
    const all = [prefix, ...parts.map(String)];
    for (const p of all)
        if (p.includes(':'))
            throw new RangeError(`custom ID part contains ":": ${p}`);
    const id = all.join(':');
    if (id.length > text_js_1.DISCORD_LIMITS.customId)
        throw new RangeError(`custom ID is longer than ${text_js_1.DISCORD_LIMITS.customId}: ${id}`);
    return id;
}
/** The parts after the prefix, or null when the ID does not start with `prefix:` (or equal `prefix`). */
function parseCustomId(id, prefix) {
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
async function replySafely(interaction, payload, opts = {}) {
    const body = (0, components_js_1.withMentions)(typeof payload === 'string' ? { content: payload } : { ...payload }, mentions_js_1.NO_MENTIONS);
    if (opts.ephemeral ?? true)
        body.flags = (0, components_js_1.addFlag)(body.flags, components_js_1.EPHEMERAL);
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
/**
 * Answer a slash command with text that takes a while to make, or may be too long for one message:
 * acknowledge at once (Discord waits 3 seconds), run the work, show the text in pieces.
 * Every piece has the same visibility (ephemeral by default) and nobody is pinged.
 *
 * On failure errorText is shown; pieces already sent stay as they are. Never throws: returns "failed".
 * When Discord refuses the acknowledgement there is nowhere to show an answer, so run() is not called.
 * After the caller's own deferReply(), the answer keeps the visibility chosen there. After a reply() or a
 * deferUpdate(), the text is sent as follow-ups (ephemeral by default, whatever the earlier message was).
 */
async function answerInChunks(interaction, run, opts = {}) {
    const acknowledged = interaction.deferred || interaction.replied;
    // Only a deferReply() still waiting for its answer has fixed the visibility (discord.js then sets a boolean).
    // After reply() each follow-up chooses its own, and after deferUpdate() editing would change the pressed message.
    const pending = interaction.deferred && !interaction.replied && typeof interaction.ephemeral === 'boolean';
    const ephemeral = (pending ? interaction.ephemeral : undefined) ?? opts.ephemeral ?? true;
    const flags = ephemeral ? { flags: components_js_1.EPHEMERAL } : {};
    const report = (err) => {
        try {
            opts.onError?.(err);
        }
        catch {
            // ignore a failing logger
        }
    };
    /** The first text takes the place of "thinking…"; the others are messages of their own. */
    let waiting = pending || !acknowledged;
    const show = async (content) => {
        if (waiting)
            await interaction.editReply({ content, allowedMentions: mentions_js_1.NO_MENTIONS });
        else
            await interaction.followUp({ content, allowedMentions: mentions_js_1.NO_MENTIONS, ...flags });
        waiting = false;
    };
    try {
        if (!acknowledged)
            await interaction.deferReply(flags);
    }
    catch (err) {
        report(err);
        return 'failed';
    }
    try {
        for (const piece of (0, text_js_1.splitForDiscord)(await run(), opts))
            await show(piece);
        return 'done';
    }
    catch (err) {
        report(err);
        try {
            const t = opts.errorText === undefined ? 'Something went wrong.' : opts.errorText;
            if (t !== null)
                await show((0, text_js_1.clip)(typeof t === 'function' ? t(err) : t, text_js_1.DISCORD_LIMITS.content));
        }
        catch {
            // the error text could not be shown either
        }
        return 'failed';
    }
}
/** True for errors that only mean "this interaction can no longer be answered". */
function isExpiredInteraction(err) {
    return (0, errors_js_1.hasDiscordCode)(err, errors_js_1.DiscordErrorCode.UnknownInteraction, errors_js_1.DiscordErrorCode.InteractionAlreadyAcknowledged);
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
function createInteractionRouter(opts) {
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
                if (beside.length === text_js_1.DISCORD_LIMITS.buttonsPerRow)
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
async function handleComponent(interaction, opts) {
    const message = interaction.message;
    const original = message.components;
    const ephemeral = (0, components_js_1.hasFlag)(message.flags, components_js_1.EPHEMERAL);
    const isV2 = (0, components_js_1.hasFlag)(message.flags, components_js_1.IS_COMPONENTS_V2);
    const originalRows = isV2 ? rowsOf(original) : [];
    const send = (body) => ephemeral
        ? interaction.editReply(body)
        : message.edit(body);
    /** components: rows to show, or 'original' to restore the message's own components. */
    const edit = (content, components) => {
        if (!isV2) {
            return send({ content: (0, text_js_1.clip)(content, text_js_1.DISCORD_LIMITS.content), components: components === 'original' ? original : components, allowedMentions: mentions_js_1.NO_MENTIONS });
        }
        const rows = components === 'original' ? originalRows : components;
        return send({ flags: components_js_1.IS_COMPONENTS_V2, components: [(0, components_js_1.textContainer)(content), ...rows], allowedMentions: mentions_js_1.NO_MENTIONS });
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
async function promptModal(interaction, opts) {
    const modalId = `modal:${interaction.id}`;
    await interaction.showModal({
        title: (0, text_js_1.clip)(opts.title, text_js_1.DISCORD_LIMITS.modalTitle),
        custom_id: modalId,
        components: opts.fields.slice(0, 5).map(f => ({
            type: 1,
            components: [
                {
                    type: 4,
                    custom_id: f.id,
                    label: (0, text_js_1.clip)(f.label, text_js_1.DISCORD_LIMITS.textInputLabel),
                    style: f.style === 'paragraph' ? 2 : 1,
                    required: f.required ?? true,
                    ...(f.placeholder !== undefined ? { placeholder: (0, text_js_1.clip)(f.placeholder, 100) } : {}),
                    ...(f.value !== undefined ? { value: (0, text_js_1.clip)(f.value, text_js_1.DISCORD_LIMITS.textInputValue, { ellipsis: '' }) } : {}),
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
exports.EVERYWHERE = { integration_types: [0, 1], contexts: [0, 1, 2] };
function commandsRoute(opts) {
    return opts.guildId ? `/applications/${opts.applicationId}/guilds/${opts.guildId}/commands` : `/applications/${opts.applicationId}/commands`;
}
/** A builder's JSON, or the plain object as it is. */
function toBody(command) {
    return typeof command === 'object' && command !== null && 'toJSON' in command ? command.toJSON() : command;
}
/**
 * Register slash commands with Discord. Replaces the existing set: commands not in the list are removed.
 * To add or update some and leave the others alone, use `addCommands`.
 * `rest` is a discord.js REST instance with its token set. Pass `guildId` for instant server-only commands.
 */
async function registerCommands(rest, opts) {
    await rest.put(commandsRoute(opts), { body: opts.commands.map(toBody) });
}
/**
 * Add slash commands one by one. A command with the same name is updated, all others are left alone,
 * so several programs (or a bot that registers one command at a time) can share an application.
 * Throws on the first one Discord refuses; those before it stay registered.
 *
 * Without `guildId` the command appears in every server the bot is in. For a command that shows private data,
 * pass the ID of your own server.
 */
async function addCommands(rest, opts) {
    for (const command of opts.commands)
        await rest.post(commandsRoute(opts), { body: toBody(command) });
}
