/** A message payload → one self-contained HTML page that looks roughly like Discord. */
import { type MarkdownOptions } from './markdown.js';
/**
 * What is about to be sent: the text, or the payload you would give to discord.js, the REST API or a webhook
 * (`content`, `embeds`, `components`, `flags`, `files`). Builders are fine: anything with `toJSON()` works.
 */
export type ShotMessage = string | object;
export interface RenderOptions extends MarkdownOptions {
    /** Shown as the sender. Default "Bot". */
    name?: string;
    /** Shown next to the name, as it is. Default "Today at 12:00". */
    time?: string;
    /** Default "dark". */
    theme?: 'dark' | 'light';
    /** Split text longer than a message can be, as `splitForDiscord(text, { fences: true })` does. Default false. */
    split?: boolean;
    /**
     * Images by file name, for `attachment://name` (a `data:` URL each). Images not used by an embed or a component
     * are drawn as attachments of the last message. Any other image is drawn as a box with its name.
     */
    images?: Readonly<Record<string, string>>;
}
export interface MessageInfo {
    /** Length of `content` as Discord counts it. */
    characters: number;
    /** Total length of the Text Displays (Components V2). */
    componentCharacters: number;
}
export interface Rendered {
    html: string;
    messages: MessageInfo[];
    /** Common reasons Discord would refuse the message (lengths, counts, a missing flag), and parts that are not drawn. */
    problems: string[];
}
/** Render one message, or several sent in a row by the same bot, as an HTML page. Loads nothing from anywhere. */
export declare function renderMessages(input: ShotMessage | ShotMessage[], opts?: RenderOptions): Rendered;
