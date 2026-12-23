"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EPHEMERAL = exports.SUPPRESS_NOTIFICATIONS = exports.IS_COMPONENTS_V2 = void 0;
exports.addFlag = addFlag;
exports.hasFlag = hasFlag;
exports.withMentions = withMentions;
exports.v2 = v2;
exports.text = text;
exports.separator = separator;
exports.thumbnail = thumbnail;
exports.section = section;
exports.gallery = gallery;
exports.container = container;
exports.textContainer = textContainer;
exports.button = button;
exports.linkButton = linkButton;
exports.select = select;
exports.actionRow = actionRow;
exports.buttonRows = buttonRows;
exports.v2Payload = v2Payload;
const mentions_js_1 = require("./mentions.js");
const text_js_1 = require("./text.js");
/** MessageFlags.IsComponentsV2 (1 << 15). */
exports.IS_COMPONENTS_V2 = 1 << 15;
/** MessageFlags.SuppressNotifications (1 << 12): "@silent". */
exports.SUPPRESS_NOTIFICATIONS = 1 << 12;
/** MessageFlags.Ephemeral (1 << 6). */
exports.EPHEMERAL = 1 << 6;
/**
 * Add a flag to whatever `flags` value a caller passed (a number, a BitField, an array of flags, or a flag name),
 * keeping the caller's flags.
 */
function addFlag(existing, flag) {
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
function hasFlag(flags, flag) {
    if (typeof flags === 'number')
        return (flags & flag) === flag;
    const f = flags;
    if (typeof f?.bitfield === 'number')
        return (f.bitfield & flag) === flag;
    return typeof f?.has === 'function' ? f.has(flag) : false;
}
/** Return `body` with allowedMentions set to `fallback` unless the caller set it (an explicit undefined counts as unset). */
function withMentions(body, fallback) {
    return body.allowedMentions === undefined ? { ...body, allowedMentions: fallback } : body;
}
/** Wrap a raw component object so discord.js serializes it as-is. */
function v2(obj) {
    return { ...obj, toJSON: () => obj };
}
/**
 * A Text Display (type 10). Markdown is allowed. Clipped to 4000 characters; note that Discord also limits
 * the total of all Text Displays in one message to 4000 (DISCORD_LIMITS.v2TextTotal) — split long text
 * into several messages with splitForDiscord.
 */
function text(content) {
    return { type: 10, content: (0, text_js_1.clip)(content, text_js_1.DISCORD_LIMITS.v2TextTotal) };
}
/** A Separator (type 14). */
function separator(opts = {}) {
    return { type: 14, divider: opts.divider ?? true, spacing: opts.spacing === 'large' ? 2 : 1 };
}
/** A Thumbnail (type 11), used as a section accessory. `url` may be `attachment://name.png`. */
function thumbnail(url, description) {
    return { type: 11, media: { url }, ...(description ? { description: (0, text_js_1.clip)(description, text_js_1.DISCORD_LIMITS.mediaDescription) } : {}) };
}
/** A Section (type 9): one to three texts with a thumbnail or button on the side. */
function section(texts, accessory) {
    const list = (Array.isArray(texts) ? texts : [texts]).slice(0, 3);
    return { type: 9, components: list.map(text), accessory };
}
/** A Media Gallery (type 12) of up to 10 images. */
function gallery(items) {
    return {
        type: 12,
        items: items.slice(0, text_js_1.DISCORD_LIMITS.galleryItems).map(i => ({
            media: { url: i.url },
            ...(i.description ? { description: (0, text_js_1.clip)(i.description, text_js_1.DISCORD_LIMITS.mediaDescription) } : {}),
            ...(i.spoiler ? { spoiler: true } : {}),
        })),
    };
}
/** A Container (type 17) holding other components. Empty entries (null/undefined/false) are skipped. */
function container(children, opts = {}) {
    return v2({
        type: 17,
        components: children.filter((c) => Boolean(c)),
        ...(opts.accentColor !== undefined ? { accent_color: opts.accentColor } : {}),
        ...(opts.spoiler ? { spoiler: true } : {}),
    });
}
/** A Container (type 17) holding one Text Display. */
function textContainer(content, opts = {}) {
    return container([text(content)], opts);
}
const BUTTON_STYLE = { primary: 1, secondary: 2, success: 3, danger: 4 };
function emojiJson(e) {
    if (e === undefined)
        return {};
    return { emoji: typeof e === 'string' ? { name: e } : e };
}
/** A button (type 2). Labels are clipped to 80 characters. */
function button(spec) {
    if (spec.customId.length > text_js_1.DISCORD_LIMITS.customId)
        throw new RangeError(`customId is longer than ${text_js_1.DISCORD_LIMITS.customId}`);
    return {
        type: 2,
        style: BUTTON_STYLE[spec.style ?? 'secondary'],
        custom_id: spec.customId,
        ...(spec.label !== undefined ? { label: (0, text_js_1.clip)(spec.label, text_js_1.DISCORD_LIMITS.buttonLabel) } : {}),
        ...emojiJson(spec.emoji),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/** A link button (style 5). */
function linkButton(spec) {
    return {
        type: 2,
        style: 5,
        url: spec.url,
        ...(spec.label !== undefined ? { label: (0, text_js_1.clip)(spec.label, text_js_1.DISCORD_LIMITS.buttonLabel) } : {}),
        ...emojiJson(spec.emoji),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/**
 * A string select menu (type 3). Options beyond 25 are dropped and texts are clipped.
 * Values must be unique and at most 100 characters: they are checked, not clipped, because a clipped value
 * could collide with another.
 */
function select(spec) {
    if (spec.customId.length > text_js_1.DISCORD_LIMITS.customId)
        throw new RangeError(`customId is longer than ${text_js_1.DISCORD_LIMITS.customId}`);
    const options = spec.options.slice(0, text_js_1.DISCORD_LIMITS.selectOptions);
    const seen = new Set();
    for (const o of options) {
        if (o.value.length > text_js_1.DISCORD_LIMITS.selectOptionValue)
            throw new RangeError(`select option value is longer than ${text_js_1.DISCORD_LIMITS.selectOptionValue}`);
        if (seen.has(o.value))
            throw new RangeError(`duplicate select option value: ${o.value}`);
        seen.add(o.value);
    }
    return {
        type: 3,
        custom_id: spec.customId,
        options: options.map(o => ({
            label: (0, text_js_1.clip)(o.label, text_js_1.DISCORD_LIMITS.selectOptionLabel),
            value: o.value,
            ...(o.description ? { description: (0, text_js_1.clip)(o.description, text_js_1.DISCORD_LIMITS.selectOptionDescription) } : {}),
            ...emojiJson(o.emoji),
            ...(o.default ? { default: true } : {}),
        })),
        ...(spec.placeholder !== undefined ? { placeholder: (0, text_js_1.clip)(spec.placeholder, text_js_1.DISCORD_LIMITS.selectPlaceholder) } : {}),
        ...(spec.minValues !== undefined ? { min_values: Math.min(spec.minValues, options.length) } : {}),
        ...(spec.maxValues !== undefined ? { max_values: Math.min(spec.maxValues, options.length) } : {}),
        ...(spec.disabled ? { disabled: true } : {}),
    };
}
/**
 * An Action Row (type 1), or null when there is nothing to put in it (Discord rejects empty rows).
 * Use buttonRows() for more than five buttons.
 */
function actionRow(items) {
    const list = items.filter((c) => Boolean(c));
    if (list.length === 0)
        return null;
    return v2({ type: 1, components: list.slice(0, text_js_1.DISCORD_LIMITS.buttonsPerRow) });
}
/** Buttons laid out five per row, at most five rows. Extra buttons are dropped. */
function buttonRows(buttons) {
    const rows = [];
    for (let i = 0; i < buttons.length && rows.length < text_js_1.DISCORD_LIMITS.actionRows; i += text_js_1.DISCORD_LIMITS.buttonsPerRow) {
        const row = actionRow(buttons.slice(i, i + text_js_1.DISCORD_LIMITS.buttonsPerRow));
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
function v2Payload(components, extra = {}) {
    const { flags, ...rest } = extra;
    const list = components.filter((c) => Boolean(c)).map(c => ('toJSON' in c ? c : v2(c)));
    return {
        allowedMentions: mentions_js_1.NO_MENTIONS,
        ...rest,
        flags: addFlag(flags, exports.IS_COMPONENTS_V2),
        components: list,
    };
}
