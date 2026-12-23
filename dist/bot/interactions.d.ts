/** Interactions: custom IDs, safe replies, routing, component handling and modals. */
import type { ChatInputCommandInteraction, Interaction, InteractionReplyOptions, MessageComponentInteraction, ModalSubmitInteraction } from 'discord.js';
/**
 * Build a custom ID from a prefix and parts: `customId('vote', pollId, 'yes')` → `"vote:123:yes"`.
 * Throws when a part contains the separator or the result is longer than 100 characters.
 */
export declare function customId(prefix: string, ...parts: Array<string | number>): string;
/** The parts after the prefix, or null when the ID does not start with `prefix:` (or equal `prefix`). */
export declare function parseCustomId(id: string, prefix: string): string[] | null;
type Repliable = {
    replied: boolean;
    deferred: boolean;
    reply(options: InteractionReplyOptions): Promise<unknown>;
    followUp(options: InteractionReplyOptions): Promise<unknown>;
};
/**
 * Answer an interaction whatever state it is in: reply, or follow up when it was already
 * replied to or deferred. Ephemeral by default, mentions off. Never throws: returns false when
 * Discord refused (an expired interaction, say).
 *
 * Note: after a public deferReply(), Discord uses the first follow-up to replace the "thinking…" message,
 * and its visibility was fixed by the defer — that answer is public even with ephemeral set.
 */
export declare function replySafely(interaction: Repliable, payload: string | InteractionReplyOptions, opts?: {
    ephemeral?: boolean;
}): Promise<boolean>;
/** True for errors that only mean "this interaction can no longer be answered". */
export declare function isExpiredInteraction(err: unknown): boolean;
type Handler<I> = (interaction: I) => unknown | Promise<unknown>;
export interface RouterOptions {
    /** Slash commands by name. */
    commands?: Record<string, Handler<ChatInputCommandInteraction>>;
    /** Autocomplete by command name. */
    autocomplete?: Record<string, Handler<Interaction>>;
    /** Context menu commands by name. */
    contextMenus?: Record<string, Handler<Interaction>>;
    /**
     * Buttons by custom ID prefix (the longest matching prefix wins). Prefixes match as written:
     * include the separator ("poll:") so "poll" does not also catch "poll_admin:…".
     */
    buttons?: Record<string, Handler<MessageComponentInteraction>>;
    /** Select menus by custom ID prefix. */
    selects?: Record<string, Handler<MessageComponentInteraction>>;
    /** Modal submits by custom ID prefix. */
    modals?: Record<string, Handler<ModalSubmitInteraction>>;
    /** Called with errors thrown by handlers (expired interactions are not reported). */
    onError?: (err: unknown, interaction: Interaction) => void;
    /** Shown (ephemeral) when a handler throws. Default "Something went wrong." Use null to show nothing. */
    errorText?: string | null;
    /** Called for an interaction no handler matched. */
    onUnhandled?: (interaction: Interaction) => void;
}
/**
 * One handler for `client.on('interactionCreate', …)` that dispatches by command name or custom ID prefix,
 * and answers with an ephemeral error message when a handler throws.
 */
export declare function createInteractionRouter(opts: RouterOptions): (interaction: Interaction) => Promise<void>;
export interface ComponentResult {
    /** New message text. */
    text: string;
    /** Components afterwards: keep the original ones, remove them, or new rows. Default "clear". */
    components?: 'keep' | 'clear' | unknown[];
}
export interface HandleComponentOptions {
    /** Text shown while running (the components are removed meanwhile, so nobody presses twice). Default "⏳ Working…". */
    busyText?: string;
    /** The work. Its result replaces the message. */
    run: () => Promise<ComponentResult>;
    /** Text shown when run() throws; the original components come back so it can be pressed again. */
    errorText: string | ((err: unknown) => string);
    /** Called when the acknowledgement succeeded, with how long it took in ms. */
    onDeferred?: (ms: number) => void;
    /** Called when Discord refuses the acknowledgement (the work still runs). */
    onDeferError?: (err: unknown) => void;
    /** Called when run() throws. */
    onError?: (err: unknown) => void;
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
export declare function handleComponent(interaction: MessageComponentInteraction, opts: HandleComponentOptions): Promise<'done' | 'failed'>;
export interface ModalField {
    id: string;
    label: string;
    /** "short" (one line, default) or "paragraph". */
    style?: 'short' | 'paragraph';
    required?: boolean;
    placeholder?: string;
    value?: string;
    minLength?: number;
    maxLength?: number;
}
type ModalOpener = {
    id: string;
    user: {
        id: string;
    };
    showModal(modal: unknown): Promise<unknown>;
    awaitModalSubmit(options: {
        filter: (s: ModalSubmitInteraction) => boolean;
        time: number;
    }): Promise<ModalSubmitInteraction>;
};
/**
 * Show a modal with text fields and wait for the same user to submit it.
 * Returns the submit interaction and the values by field ID, or null on timeout.
 * The modal's custom ID is unique per call, so two open modals never mix.
 */
export declare function promptModal(interaction: ModalOpener, opts: {
    title: string;
    fields: ModalField[];
    timeMs?: number;
}): Promise<{
    submit: ModalSubmitInteraction;
    values: Record<string, string>;
} | null>;
/** Command availability everywhere: server installs and user installs, in servers, the bot's DMs and other DMs. */
export declare const EVERYWHERE: {
    readonly integration_types: readonly [0, 1];
    readonly contexts: readonly [0, 1, 2];
};
/**
 * Register slash commands with Discord (replaces the existing set).
 * `rest` is a discord.js REST instance with its token set. Pass `guildId` for instant server-only commands.
 */
export declare function registerCommands(rest: {
    put(route: `/${string}`, options: {
        body: unknown;
    }): Promise<unknown>;
}, opts: {
    applicationId: string;
    guildId?: string;
    commands: unknown[];
}): Promise<void>;
export {};
