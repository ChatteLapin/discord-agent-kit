/**
 * Builders for message components as plain JSON (no discord.js builders needed).
 * Works for Components V2 messages (container, text, section, gallery, separator)
 * and for classic messages (action rows with buttons and select menus).
 * Values are clipped to Discord's limits, so a long label never makes the request fail.
 */
import type { MessageCreateOptions, MessageEditOptions } from 'discord.js';
/** MessageFlags.IsComponentsV2 (1 << 15). */
export declare const IS_COMPONENTS_V2: number;
/** MessageFlags.SuppressNotifications (1 << 12): "@silent". */
export declare const SUPPRESS_NOTIFICATIONS: number;
/** MessageFlags.Ephemeral (1 << 6). */
export declare const EPHEMERAL: number;
/**
 * Add a flag to whatever `flags` value a caller passed (a number, a BitField, an array of flags, or a flag name),
 * keeping the caller's flags.
 */
export declare function addFlag(existing: unknown, flag: number): number | unknown[];
/** True when `flags` (a number or a BitField) has `flag`. */
export declare function hasFlag(flags: unknown, flag: number): boolean;
/** Return `body` with allowedMentions set to `fallback` unless the caller set it (an explicit undefined counts as unset). */
export declare function withMentions<T extends {
    allowedMentions?: unknown;
}>(body: T, fallback: unknown): T;
/** Wrap a raw component object so discord.js serializes it as-is. */
export declare function v2<T extends object>(obj: T): T & {
    toJSON(): T;
};
export type RawComponent = {
    type: number;
    [key: string]: unknown;
};
/**
 * A Text Display (type 10). Markdown is allowed. Clipped to 4000 characters; note that Discord also limits
 * the total of all Text Displays in one message to 4000 (DISCORD_LIMITS.v2TextTotal) — split long text
 * into several messages with splitForDiscord.
 */
export declare function text(content: string): RawComponent;
/** A Separator (type 14). */
export declare function separator(opts?: {
    divider?: boolean;
    spacing?: 'small' | 'large';
}): RawComponent;
/** A Thumbnail (type 11), used as a section accessory. `url` may be `attachment://name.png`. */
export declare function thumbnail(url: string, description?: string): RawComponent;
/** A Section (type 9): one to three texts with a thumbnail or button on the side. */
export declare function section(texts: string | string[], accessory: RawComponent): RawComponent;
export interface GalleryItem {
    /** https URL or `attachment://name.png`. */
    url: string;
    description?: string;
    spoiler?: boolean;
}
/** A Media Gallery (type 12) of up to 10 images. */
export declare function gallery(items: GalleryItem[]): RawComponent;
/** A Container (type 17) holding other components. Empty entries (null/undefined/false) are skipped. */
export declare function container(children: Array<RawComponent | null | undefined | false>, opts?: {
    accentColor?: number;
    spoiler?: boolean;
}): RawComponent & {
    toJSON(): RawComponent;
};
/** A Container (type 17) holding one Text Display. */
export declare function textContainer(content: string, opts?: {
    accentColor?: number;
}): RawComponent & {
    toJSON(): RawComponent;
};
declare const BUTTON_STYLE: {
    readonly primary: 1;
    readonly secondary: 2;
    readonly success: 3;
    readonly danger: 4;
};
export type ButtonStyleName = keyof typeof BUTTON_STYLE;
export interface ButtonSpec {
    customId: string;
    label?: string;
    style?: ButtonStyleName;
    /** A unicode emoji, or `{ id, name?, animated? }` for a custom emoji. */
    emoji?: string | {
        id: string;
        name?: string;
        animated?: boolean;
    };
    disabled?: boolean;
}
/** A button (type 2). Labels are clipped to 80 characters. */
export declare function button(spec: ButtonSpec): RawComponent;
/** A link button (style 5). */
export declare function linkButton(spec: {
    url: string;
    label?: string;
    emoji?: ButtonSpec['emoji'];
    disabled?: boolean;
}): RawComponent;
export interface SelectOption {
    label: string;
    value: string;
    description?: string;
    emoji?: ButtonSpec['emoji'];
    default?: boolean;
}
export interface SelectSpec {
    customId: string;
    options: SelectOption[];
    placeholder?: string;
    minValues?: number;
    maxValues?: number;
    disabled?: boolean;
}
/**
 * A string select menu (type 3). Options beyond 25 are dropped and texts are clipped.
 * Values must be unique and at most 100 characters: they are checked, not clipped, because a clipped value
 * could collide with another.
 */
export declare function select(spec: SelectSpec): RawComponent;
/**
 * An Action Row (type 1), or null when there is nothing to put in it (Discord rejects empty rows).
 * Use buttonRows() for more than five buttons.
 */
export declare function actionRow(items: Array<RawComponent | null | undefined | false>): (RawComponent & {
    toJSON(): RawComponent;
}) | null;
/** Buttons laid out five per row, at most five rows. Extra buttons are dropped. */
export declare function buttonRows(buttons: RawComponent[]): Array<RawComponent & {
    toJSON(): RawComponent;
}>;
/** Options for sending or editing a message with Components V2. */
export type V2Payload = MessageCreateOptions & MessageEditOptions;
/**
 * A full message body for Components V2: sets the flag, drops empty components, turns mentions off.
 * Extra fields (files, attachments, allowedMentions, flags such as SUPPRESS_NOTIFICATIONS) are merged in.
 *
 * When editing a message to change its images, pass `attachments: []` so the old files are removed.
 */
export declare function v2Payload(components: Array<RawComponent | null | undefined | false>, extra?: Partial<V2Payload> & {
    flags?: number;
}): V2Payload;
export {};
