/**
 * Receiving interactions over HTTP (an "Interactions Endpoint URL") instead of the gateway:
 * signature checks, response types and follow-ups with the interaction token.
 */
import { type KeyObject } from 'node:crypto';
import type { DiscordRest } from './client.js';
import { type MessagePayload, type RawMessage } from './messages.js';
export declare const InteractionType: {
    readonly Ping: 1;
    readonly ApplicationCommand: 2;
    readonly MessageComponent: 3;
    readonly ApplicationCommandAutocomplete: 4;
    readonly ModalSubmit: 5;
};
export declare const InteractionResponseType: {
    readonly Pong: 1;
    readonly ChannelMessageWithSource: 4;
    readonly DeferredChannelMessageWithSource: 5;
    readonly DeferredUpdateMessage: 6;
    readonly UpdateMessage: 7;
    readonly ApplicationCommandAutocompleteResult: 8;
    readonly Modal: 9;
};
/** Turn the application's public key (hex, from the developer portal) into a key object, once. */
export declare function interactionPublicKey(hex: string): KeyObject;
export interface VerifyOptions {
    /** Reject timestamps older (or further in the future) than this many seconds. Default 300; 0 turns it off. */
    maxAgeSeconds?: number;
    now?: () => number;
}
/**
 * Check X-Signature-Ed25519 / X-Signature-Timestamp against the raw request body. Never throws:
 * missing or malformed input gives false. Answer 401 when it returns false (Discord tests this).
 */
export declare function verifyInteractionRequest(publicKey: KeyObject | string, signature: string | null | undefined, timestamp: string | null | undefined, rawBody: string | Uint8Array, opts?: VerifyOptions): boolean;
/** Body for answering with a message (mentions off unless set). `ephemeral` adds flag 64. */
export declare function messageResponse(payload: MessagePayload | string, opts?: {
    ephemeral?: boolean;
    update?: boolean;
}): {
    type: 4 | 7;
    data: MessagePayload;
};
/** Body for "thinking…" (a new message later) or, with update, for acknowledging a component silently. */
export declare function deferResponse(opts?: {
    ephemeral?: boolean;
    update?: boolean;
}): {
    type: 6;
} | {
    data?: {
        flags: number;
    } | undefined;
    type: 5;
};
/** Edit the original response (after a defer). Uses the interaction token; no bot token is sent. */
export declare function editOriginalResponse(rest: DiscordRest, applicationId: string, interactionToken: string, payload: MessagePayload | string): Promise<RawMessage>;
/** Send a follow-up message (interaction tokens last 15 minutes). */
export declare function followUp(rest: DiscordRest, applicationId: string, interactionToken: string, payload: MessagePayload | string, opts?: {
    ephemeral?: boolean;
}): Promise<RawMessage>;
