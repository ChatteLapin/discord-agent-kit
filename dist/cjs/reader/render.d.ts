import type { ThreadRecord } from "./fetch.js";
import type { MessageRecord } from "./text.js";
export declare function renderText(alias: string, recs: MessageRecord[], omitted: number, now: Date, nonce: string, note: string): string;
export declare function renderJson(alias: string, recs: MessageRecord[], omitted: number, now: Date, note: string): string;
export declare function renderThreadsText(alias: string, recs: ThreadRecord[], now: Date, nonce: string, note: string): string;
export declare function renderThreadsJson(alias: string, recs: ThreadRecord[], now: Date, note: string): string;
