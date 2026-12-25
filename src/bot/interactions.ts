/** Interactions: custom IDs, safe replies, routing, component handling and modals. */
import type {
  ChatInputCommandInteraction,
  Interaction,
  InteractionDeferReplyOptions,
  InteractionEditReplyOptions,
  InteractionReplyOptions,
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from 'discord.js';
import { EPHEMERAL, IS_COMPONENTS_V2, addFlag, hasFlag, textContainer, withMentions } from './components.js';
import { DiscordErrorCode, hasDiscordCode } from './errors.js';
import { NO_MENTIONS } from './mentions.js';
import { DISCORD_LIMITS as L, clip, splitForDiscord, type SplitOptions } from './text.js';

/**
 * Build a custom ID from a prefix and parts: `customId('vote', pollId, 'yes')` → `"vote:123:yes"`.
 * Throws when a part contains the separator or the result is longer than 100 characters.
 */
export function customId(prefix: string, ...parts: Array<string | number>): string {
  const all = [prefix, ...parts.map(String)];
  for (const p of all) if (p.includes(':')) throw new RangeError(`custom ID part contains ":": ${p}`);
  const id = all.join(':');
  if (id.length > L.customId) throw new RangeError(`custom ID is longer than ${L.customId}: ${id}`);
  return id;
}

/** The parts after the prefix, or null when the ID does not start with `prefix:` (or equal `prefix`). */
export function parseCustomId(id: string, prefix: string): string[] | null {
  if (id === prefix) return [];
  if (!id.startsWith(prefix + ':')) return null;
  return id.slice(prefix.length + 1).split(':');
}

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
export async function replySafely(
  interaction: Repliable,
  payload: string | InteractionReplyOptions,
  opts: { ephemeral?: boolean } = {},
): Promise<boolean> {
  const body: InteractionReplyOptions = withMentions(typeof payload === 'string' ? { content: payload } : { ...payload }, NO_MENTIONS);
  if (opts.ephemeral ?? true) (body as { flags: unknown }).flags = addFlag(body.flags, EPHEMERAL);
  try {
    if (interaction.replied || interaction.deferred) await interaction.followUp(body);
    else await interaction.reply(body);
    return true;
  } catch {
    return false;
  }
}

type Answerable = Repliable & {
  /** Set by discord.js once the interaction was replied to or deferred. */
  ephemeral?: boolean | null;
  deferReply(options: InteractionDeferReplyOptions): Promise<unknown>;
  editReply(options: InteractionEditReplyOptions): Promise<unknown>;
};

export interface AnswerOptions extends SplitOptions {
  /** Only the person who used the command sees the answer. Default true. */
  ephemeral?: boolean;
  /** Shown when run() throws or a piece cannot be sent. Default "Something went wrong." Use null to show nothing. */
  errorText?: string | null | ((err: unknown) => string);
  /** Called with whatever went wrong, a refused acknowledgement included. */
  onError?: (err: unknown) => void;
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
export async function answerInChunks(interaction: Answerable, run: () => string | Promise<string>, opts: AnswerOptions = {}): Promise<'done' | 'failed'> {
  const acknowledged = interaction.deferred || interaction.replied;
  // Only a deferReply() still waiting for its answer has fixed the visibility (discord.js then sets a boolean).
  // After reply() each follow-up chooses its own, and after deferUpdate() editing would change the pressed message.
  const pending = interaction.deferred && !interaction.replied && typeof interaction.ephemeral === 'boolean';
  const ephemeral = (pending ? interaction.ephemeral : undefined) ?? opts.ephemeral ?? true;
  const flags = ephemeral ? { flags: EPHEMERAL } : {};
  const report = (err: unknown) => {
    try {
      opts.onError?.(err);
    } catch {
      // ignore a failing logger
    }
  };
  /** The first text takes the place of "thinking…"; the others are messages of their own. */
  let waiting = pending || !acknowledged;
  const show = async (content: string) => {
    if (waiting) await interaction.editReply({ content, allowedMentions: NO_MENTIONS });
    else await interaction.followUp({ content, allowedMentions: NO_MENTIONS, ...flags } as InteractionReplyOptions);
    waiting = false;
  };
  try {
    if (!acknowledged) await interaction.deferReply(flags as InteractionDeferReplyOptions);
  } catch (err) {
    report(err);
    return 'failed';
  }
  try {
    for (const piece of splitForDiscord(await run(), opts)) await show(piece);
    return 'done';
  } catch (err) {
    report(err);
    try {
      const t = opts.errorText === undefined ? 'Something went wrong.' : opts.errorText;
      if (t !== null) await show(clip(typeof t === 'function' ? t(err) : t, L.content));
    } catch {
      // the error text could not be shown either
    }
    return 'failed';
  }
}

/** True for errors that only mean "this interaction can no longer be answered". */
export function isExpiredInteraction(err: unknown): boolean {
  return hasDiscordCode(err, DiscordErrorCode.UnknownInteraction, DiscordErrorCode.InteractionAlreadyAcknowledged);
}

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

function byPrefix<I>(table: Record<string, Handler<I>> | undefined, id: string): Handler<I> | undefined {
  if (!table) return undefined;
  let best: string | undefined;
  for (const prefix of Object.keys(table)) {
    if (id.startsWith(prefix) && (best === undefined || prefix.length > best.length)) best = prefix;
  }
  return best === undefined ? undefined : table[best];
}

/**
 * One handler for `client.on('interactionCreate', …)` that dispatches by command name or custom ID prefix,
 * and answers with an ephemeral error message when a handler throws.
 */
export function createInteractionRouter(opts: RouterOptions): (interaction: Interaction) => Promise<void> {
  const errorText = opts.errorText === undefined ? 'Something went wrong.' : opts.errorText;
  return async interaction => {
    const i = interaction as Interaction & Record<string, unknown>;
    let handler: Handler<never> | undefined;
    if (interaction.isChatInputCommand()) handler = opts.commands?.[interaction.commandName];
    else if (interaction.isAutocomplete()) handler = opts.autocomplete?.[interaction.commandName];
    else if (interaction.isContextMenuCommand()) handler = opts.contextMenus?.[interaction.commandName];
    else if (interaction.isButton()) handler = byPrefix(opts.buttons, interaction.customId);
    else if (interaction.isAnySelectMenu()) handler = byPrefix(opts.selects, interaction.customId);
    else if (interaction.isModalSubmit()) handler = byPrefix(opts.modals, interaction.customId);
    if (!handler) {
      opts.onUnhandled?.(interaction);
      return;
    }
    try {
      await (handler as Handler<Interaction>)(interaction);
    } catch (err) {
      if (isExpiredInteraction(err)) return;
      opts.onError?.(err, interaction);
      if (errorText !== null && !interaction.isAutocomplete() && 'reply' in i) {
        await replySafely(interaction as unknown as Repliable, errorText);
      }
    }
  };
}

type RawPart = { type?: number; data?: { type?: number }; components?: readonly unknown[]; accessory?: unknown; toJSON?: () => unknown };

/**
 * The buttons and select menus of a Components V2 message as action rows, wherever they sit:
 * at the top, inside a container, or beside a section's text (those are gathered into rows of their own).
 */
function rowsOf(components: readonly unknown[]): unknown[] {
  const rows: unknown[] = [];
  let beside: unknown[] = [];
  const flush = () => {
    if (beside.length > 0) rows.push({ type: 1, components: beside });
    beside = [];
  };
  const walk = (parts: readonly unknown[]): void => {
    for (const part of parts as readonly RawPart[]) {
      const type = part.type ?? part.data?.type;
      if (type === 1) {
        flush();
        rows.push(part);
      } else if (type === 17) walk(part.components ?? []);
      else if (type === 9) {
        const extra = part.accessory as RawPart | undefined;
        if (!extra || (extra.type ?? extra.data?.type) !== 2) continue; // a picture, not a button
        beside.push(extra.toJSON ? extra.toJSON() : extra);
        if (beside.length === L.buttonsPerRow) flush();
      }
    }
  };
  walk(components);
  flush();
  return rows;
}

type ComponentsOf = MessageComponentInteraction['message']['components'];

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
export async function handleComponent(interaction: MessageComponentInteraction, opts: HandleComponentOptions): Promise<'done' | 'failed'> {
  const message = interaction.message;
  const original: ComponentsOf = message.components;
  const ephemeral = hasFlag(message.flags, EPHEMERAL);
  const isV2 = hasFlag(message.flags, IS_COMPONENTS_V2);
  const originalRows = isV2 ? rowsOf(original) : [];
  const send = (body: Record<string, unknown>) =>
    ephemeral
      ? interaction.editReply(body as Parameters<typeof interaction.editReply>[0])
      : message.edit(body as Parameters<typeof message.edit>[0]);
  /** components: rows to show, or 'original' to restore the message's own components. */
  const edit = (content: string, components: unknown[] | 'original') => {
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
  } catch (err) {
    opts.onDeferError?.(err);
  }
  try {
    // A refused acknowledgement also refuses this edit on an ephemeral message. The work matters more.
    await edit(opts.busyText ?? '⏳ Working…', []).catch(() => undefined);
    const result = await opts.run();
    const c = result.components ?? 'clear';
    await edit(result.text, c === 'keep' ? 'original' : c === 'clear' ? [] : c);
    return 'done';
  } catch (err) {
    opts.onError?.(err);
    const t = typeof opts.errorText === 'function' ? opts.errorText(err) : opts.errorText;
    await edit(t, 'original').catch(() => undefined);
    return 'failed';
  }
}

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
  user: { id: string };
  showModal(modal: unknown): Promise<unknown>;
  awaitModalSubmit(options: { filter: (s: ModalSubmitInteraction) => boolean; time: number }): Promise<ModalSubmitInteraction>;
};

/**
 * Show a modal with text fields and wait for the same user to submit it.
 * Returns the submit interaction and the values by field ID, or null on timeout.
 * The modal's custom ID is unique per call, so two open modals never mix.
 */
export async function promptModal(
  interaction: ModalOpener,
  opts: { title: string; fields: ModalField[]; timeMs?: number },
): Promise<{ submit: ModalSubmitInteraction; values: Record<string, string> } | null> {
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
    const values: Record<string, string> = {};
    for (const f of opts.fields.slice(0, 5)) {
      try {
        values[f.id] = submit.fields.getTextInputValue(f.id);
      } catch {
        values[f.id] = '';
      }
    }
    return { submit, values };
  } catch {
    return null;
  }
}

/** Command availability everywhere: server installs and user installs, in servers, the bot's DMs and other DMs. */
export const EVERYWHERE = { integration_types: [0, 1], contexts: [0, 1, 2] } as const;

function commandsRoute(opts: { applicationId: string; guildId?: string }): `/${string}` {
  return opts.guildId ? `/applications/${opts.applicationId}/guilds/${opts.guildId}/commands` : `/applications/${opts.applicationId}/commands`;
}

/** A builder's JSON, or the plain object as it is. */
function toBody(command: unknown): unknown {
  return typeof command === 'object' && command !== null && 'toJSON' in command ? (command as { toJSON(): unknown }).toJSON() : command;
}

/**
 * Register slash commands with Discord. Replaces the existing set: commands not in the list are removed.
 * To add or update some and leave the others alone, use `addCommands`.
 * `rest` is a discord.js REST instance with its token set. Pass `guildId` for instant server-only commands.
 */
export async function registerCommands(
  rest: { put(route: `/${string}`, options: { body: unknown }): Promise<unknown> },
  opts: { applicationId: string; guildId?: string; commands: unknown[] },
): Promise<void> {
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
export async function addCommands(
  rest: { post(route: `/${string}`, options: { body: unknown }): Promise<unknown> },
  opts: { applicationId: string; guildId?: string; commands: readonly unknown[] },
): Promise<void> {
  for (const command of opts.commands) await rest.post(commandsRoute(opts), { body: toBody(command) });
}
