/** Discord's flavour of Markdown → HTML. Everything that is not markup is escaped. */
export interface MarkdownOptions {
    /** Names for mentions and channels, by ID. An unknown ID is shown as it is. */
    names?: Readonly<Record<string, string>>;
    /** Locale for `<t:…>` timestamps. Default "en-US". */
    locale?: string;
    /** Time zone for `<t:…>` timestamps. Default: the machine's. */
    timeZone?: string;
    /** "Now", for relative timestamps. Default: the current time. */
    now?: Date;
}
export declare function escapeHtml(value: unknown): string;
/** Text of a `<t:seconds:style>` timestamp, or null when the date is out of range. */
export declare function formatTimestamp(seconds: number, style: string, o?: MarkdownOptions): string | null;
/** A message's Markdown as HTML. */
export declare function markdownToHtml(text: string, opts?: MarkdownOptions): string;
/** One line of Markdown (an embed's title or a field's name): no headings, lists or quotes. */
export declare function inlineMarkdownToHtml(text: string, opts?: MarkdownOptions): string;
