/** Text helpers: Discord's limits, clipping and splitting long text. */
/** Limits enforced by Discord (characters unless noted). */
export declare const DISCORD_LIMITS: {
    readonly content: 2000;
    readonly embedDescription: 4096;
    readonly buttonLabel: 80;
    readonly buttonsPerRow: 5;
    readonly actionRows: 5;
    readonly customId: 100;
    readonly selectOptions: 25;
    readonly selectOptionLabel: 100;
    readonly selectOptionValue: 100;
    readonly selectOptionDescription: 100;
    readonly selectPlaceholder: 150;
    readonly modalTitle: 45;
    readonly textInputLabel: 45;
    readonly textInputValue: 4000;
    readonly threadName: 100;
    readonly mediaDescription: 1024;
    readonly galleryItems: 10;
    readonly forumTags: 5;
    /** Total characters of Text Displays in one Components V2 message. */
    readonly v2TextTotal: 4000;
};
/** Discord's hard limit is 2000 characters; stay a little below it. */
export declare const DISCORD_CHUNK = 1900;
export interface ClipOptions {
    /** Appended when the text was shortened. Default "…". Use "" for none. */
    ellipsis?: string;
}
/**
 * Shorten `text` to at most `max` characters (UTF-16 units, as Discord counts),
 * ending with an ellipsis when it was cut. Never splits an emoji's surrogate pair.
 */
export declare function clip(text: string, max: number, opts?: ClipOptions): string;
export interface SplitOptions {
    /** Maximum characters per piece. Default 1900. */
    limit?: number;
    /** Close a ``` code block at the end of a piece and reopen it (same language) in the next. Default false. */
    fences?: boolean;
    /** When a single line is too long, cut it at a space if there is one in the last half. Default false. */
    wordBreak?: boolean;
}
/**
 * Split text into pieces of at most `limit` characters, at line breaks where possible.
 * A line longer than the limit is cut inside the line (never inside a surrogate pair).
 * Always returns at least one piece.
 *
 * `splitForDiscord(text)`, `splitForDiscord(text, 1000)` or `splitForDiscord(text, { fences: true })`.
 */
export declare function splitForDiscord(text: string, opts?: number | SplitOptions): string[];
