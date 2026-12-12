export declare const REDACTIONS: ReadonlyArray<readonly [RegExp, string]>;
export declare function componentTexts(comps: unknown): unknown[];
export declare function displayName(user: unknown): string;
export declare function authorLabel(m: unknown): string;
export declare function replaceMarkup(text: string, m: unknown): string;
export declare function redact(text: string): string;
/** Normalise line breaks to \n and remove other control and direction-changing characters. */
export declare function cleanText(text: string): string;
export declare function oneLine(text: string): string;
export declare function messageText(m: unknown): string;
export interface MessageRecord {
    time: string;
    author: string;
    text: string;
    author_id?: string;
    images?: string[];
}
export declare function toRecords(messages: unknown[], authorIds?: boolean): MessageRecord[];
/** Drop the oldest records once the size budget is exceeded. Returns [kept, omittedCount]. */
export declare function applyBudget(recs: MessageRecord[], maxChars?: number): [MessageRecord[], number];
