import { NO_MENTIONS } from './mentions.js';
import { DISCORD_LIMITS as L, clip } from './text.js';
/** MessageFlags.IsComponentsV2 (1 << 15). */
export const IS_COMPONENTS_V2 = 1 << 15;
/** MessageFlags.SuppressNotifications (1 << 12): "@silent". */
export const SUPPRESS_NOTIFICATIONS = 1 << 12;
/** MessageFlags.Ephemeral (1 << 6). */
export const EPHEMERAL = 1 << 6;
/**
 * Add a flag to whatever `flags` value a caller passed (a number, a BitField, an array of flags, or a flag name),
 * keeping the caller's flags.
 */
export function addFlag(existing, flag) {
    const f = existing;
    if (f === undefined || f === null)
        return flag;
    if (typeof f === 'number')
        return f | flag;
    if (Array.isArray(f))
        return [...f, flag];
    if (typeof f === 'object' && typeof f.bitfield === 'number')
        return f.bitfield | flag;
    return [f, flag];
}
/** True when `flags` (a number or a BitField) has `flag`. */
export function hasFlag(flags, flag) {
    if (typeof flags === 'number')
        return (flags & flag) === flag;
    const f = flags;
    if (typeof f?.bitfield === 'number')
        return (f.bitfield & flag) === flag;
    return typeof f?.has === 'function' ? f.has(flag) : false;
}
/** Return `body` with allowedMentions set to `fallback` unless the caller set it (an explicit undefined counts as unset). */
export function withMentions(body, fallback) {
    return body.allowedMentions === undefined ? { ...body, allowedMentions: fallback } : body;
}
/** Wrap a raw component object so discord.js serializes it as-is. */
export function v2(obj) {
    return { ...obj, toJSON: () => obj };
}
/**
 * A Text Display (type 10). Markdown is allowed. Clipped to 4000 characters; note that Discord also limits
 * the total of all Text Displays in one message to 4000 (DISCORD_LIMITS.v2TextTotal) — split long text
 * into several messages with splitForDiscord.
 */
export function text(content) {
    return { type: 10, content: clip(content, L.v2TextTotal) };
}
/** A Separator (type 14). */
export function separator(opts = {}) {
    return { type: 14, divider: opts.divider ?? true, spacing: opts.spacing === 'large' ? 2 : 1 };
}
/** A Thumbnail (type 11), used as a section accessory. `url` may be `attachment://name.png`. */
export function thumbnail(url, description) {
    return { type: 11, media: { url }, ...(description ? { description: clip(description, L.mediaDescription) } : {}) };
}
/** A Section (type 9): one to three texts with a thumbnail or button on the side. */
export function section(texts, accessory) {
    const list = (Array.isArray(texts) ? texts : [texts]).slice(0, 3);
    return { type: 9, components: list.map(text), accessory };
}
/** A Media Gallery (type 12) of up to 10 images. */
export function gallery(items) {
    return {
        type: 12,
        items: items.slice(0, L.galleryItems).map(i => ({
            media: { url: i.url },
            ...(i.description ? { description: clip(i.description, L.mediaDescription) } : {}),
            ...(i.spoiler ? { spoiler: true } : {}),
        })),
    };
}
/** A Container (type 17) holding other components. Empty entries (null/undefined/false) are skipped. */
export function container(children, opts = {}) {
    return v2({
        type: 17,
        components: children.filter((c) => Boolean(c)),
        ...(opts.accentColor !== undefined ? { accent_color: opts.accentColor } : {}),
        ...(opts.spoiler ? { spoiler: true } : {}),
    });
}
/** A Container (type 17) holding one Text Display. */
export function textContainer(content, opts = {}) {
    return container([text(content)], opts);
}
const BUTTON_STYLE = { primary: 1, secondary: 2, success: 3, danger: 4 };
function emojiJson(e) {
    if (e === undefined)
        return {};
    return { emoji: typeof e === 'string' ? { name: e } : e };
}
/** A button (type 2). Labels are clipped to 80 characters. */
export function button(spec) {
    if (spec.customId.length > L.customId)
        throw new RangeError(`customId is longer than ${L.customId}`);
    return {
        type: 2,
        style: BUTTON_STYLE[spec.style ?? 'secondary'],
        custom_id: spec.customId,
        ...(spec.label !== undefined ? { label: clip(spec.label, L.buttonLabel) } : {}),
        ...emojiJson(spec.emoji),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/** A link button (style 5). */
export function linkButton(spec) {
    return {
        type: 2,
        style: 5,
        url: spec.url,
        ...(spec.label !== undefined ? { label: clip(spec.label, L.buttonLabel) } : {}),
        ...emojiJson(spec.emoji),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/**
 * A string select menu (type 3). Options beyond 25 are dropped and texts are clipped.
 * Values must be unique and at most 100 characters: they are checked, not clipped, because a clipped value
 * could collide with another.
 */
export function select(spec) {
    if (spec.customId.length > L.customId)
        throw new RangeError(`customId is longer than ${L.customId}`);
    const options = spec.options.slice(0, L.selectOptions);
    const seen = new Set();
    for (const o of options) {
        if (o.value.length > L.selectOptionValue)
            throw new RangeError(`select option value is longer than ${L.selectOptionValue}`);
        if (seen.has(o.value))
            throw new RangeError(`duplicate select option value: ${o.value}`);
        seen.add(o.value);
    }
    return {
        type: 3,
        custom_id: spec.customId,
        options: options.map(o => ({
            label: clip(o.label, L.selectOptionLabel),
            value: o.value,
            ...(o.description ? { description: clip(o.description, L.selectOptionDescription) } : {}),
            ...emojiJson(o.emoji),
            ...(o.default ? { default: true } : {}),
        })),
        ...(spec.placeholder !== undefined ? { placeholder: clip(spec.placeholder, L.selectPlaceholder) } : {}),
        ...(spec.minValues !== undefined ? { min_values: Math.min(spec.minValues, options.length) } : {}),
        ...(spec.maxValues !== undefined ? { max_values: Math.min(spec.maxValues, options.length) } : {}),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/**
 * An Action Row (type 1), or null when there is nothing to put in it (Discord rejects empty rows).
 * Use buttonRows() for more than five buttons.
 */
export function actionRow(items) {
    const list = items.filter((c) => Boolean(c));
    if (list.length === 0)
        return null;
    return v2({ type: 1, components: list.slice(0, L.buttonsPerRow) });
}
/** Buttons laid out five per row, at most five rows. Extra buttons are dropped. */
export function buttonRows(buttons) {
    const rows = [];
    for (let i = 0; i < buttons.length && rows.length < L.actionRows; i += L.buttonsPerRow) {
        const row = actionRow(buttons.slice(i, i + L.buttonsPerRow));
        if (row)
            rows.push(row);
    }
    return rows;
}
/**
 * A full message body for Components V2: sets the flag, drops empty components, turns mentions off.
 * Extra fields (files, attachments, allowedMentions, flags such as SUPPRESS_NOTIFICATIONS) are merged in.
 *
 * When editing a message to change its images, pass `attachments: []` so the old files are removed.
 */
export function v2Payload(components, extra = {}) {
    const { flags, ...rest } = extra;
    const list = components.filter((c) => Boolean(c)).map(c => ('toJSON' in c ? c : v2(c)));
    return {
        allowedMentions: NO_MENTIONS,
        ...rest,
        flags: addFlag(flags, IS_COMPONENTS_V2),
        components: list,
    };
}
