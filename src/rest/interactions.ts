/**
 * Receiving interactions over HTTP (an "Interactions Endpoint URL") instead of the gateway:
 * signature checks, response types and follow-ups with the interaction token.
 */

import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import type { DiscordRest } from './client.js';
import { NO_MENTIONS_RAW, type MessagePayload, type RawMessage } from './messages.js';

export const InteractionType = {
  Ping: 1,
  ApplicationCommand: 2,
  MessageComponent: 3,
  ApplicationCommandAutocomplete: 4,
  ModalSubmit: 5,
} as const;

export const InteractionResponseType = {
  Pong: 1,
  ChannelMessageWithSource: 4,
  DeferredChannelMessageWithSource: 5,
  DeferredUpdateMessage: 6,
  UpdateMessage: 7,
  ApplicationCommandAutocompleteResult: 8,
  Modal: 9,
} as const;

// DER prefix of an Ed25519 SubjectPublicKeyInfo; Discord gives the raw 32-byte key in hex.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Turn the application's public key (hex, from the developer portal) into a key object, once. */
export function interactionPublicKey(hex: string): KeyObject {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new TypeError('public key must be 64 hex characters');
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });
}

export interface VerifyOptions {
  /** Reject timestamps older (or further in the future) than this many seconds. Default 300; 0 turns it off. */
  maxAgeSeconds?: number;
  now?: () => number;
}

/**
 * Check X-Signature-Ed25519 / X-Signature-Timestamp against the raw request body. Never throws:
 * missing or malformed input gives false. Answer 401 when it returns false (Discord tests this).
 */
export function verifyInteractionRequest(publicKey: KeyObject | string, signature: string | null | undefined,
  timestamp: string | null | undefined, rawBody: string | Uint8Array, opts: VerifyOptions = {}): boolean {
  try {
    if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    // NaN (an unset variable passed through Number()) must not turn the check off
    const maxAge = opts.maxAgeSeconds === undefined || Number.isNaN(opts.maxAgeSeconds) ? 300 : opts.maxAgeSeconds;
    if (maxAge > 0) {
      const ts = Number(timestamp);
      const now = (opts.now ?? Date.now)() / 1000;
      if (!Number.isFinite(ts) || Math.abs(now - ts) > maxAge) return false;
    }
    const key = typeof publicKey === 'string' ? interactionPublicKey(publicKey) : publicKey;
    const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody);
    return cryptoVerify(null, Buffer.concat([Buffer.from(timestamp, 'utf8'), body]), key, Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

function safe(p: MessagePayload): MessagePayload {
  return p.allowed_mentions === undefined ? { ...p, allowed_mentions: NO_MENTIONS_RAW } : p;
}

/** Body for answering with a message (mentions off unless set). `ephemeral` adds flag 64. */
export function messageResponse(payload: MessagePayload | string, opts: { ephemeral?: boolean; update?: boolean } = {}) {
  const data = safe(typeof payload === 'string' ? { content: payload } : { ...payload });
  if (opts.ephemeral) data.flags = (data.flags ?? 0) | 64;
  return { type: opts.update ? InteractionResponseType.UpdateMessage : InteractionResponseType.ChannelMessageWithSource, data };
}

/** Body for "thinking…" (a new message later) or, with update, for acknowledging a component silently. */
export function deferResponse(opts: { ephemeral?: boolean; update?: boolean } = {}) {
  if (opts.update) return { type: InteractionResponseType.DeferredUpdateMessage };
  return { type: InteractionResponseType.DeferredChannelMessageWithSource, ...(opts.ephemeral ? { data: { flags: 64 } } : {}) };
}

function checkIds(applicationId: string, token: string): void {
  if (!/^\d{17,20}$/.test(applicationId) || !/^[\w.-]+$/.test(token)) throw new TypeError('malformed application id or interaction token');
}

/** Edit the original response (after a defer). Uses the interaction token; no bot token is sent. */
export function editOriginalResponse(rest: DiscordRest, applicationId: string, interactionToken: string,
  payload: MessagePayload | string): Promise<RawMessage> {
  checkIds(applicationId, interactionToken);
  const p = safe(typeof payload === 'string' ? { content: payload } : payload);
  return rest.patch<RawMessage>(`/webhooks/${applicationId}/${interactionToken}/messages/@original`, p, { auth: false });
}

/** Send a follow-up message (interaction tokens last 15 minutes). */
export function followUp(rest: DiscordRest, applicationId: string, interactionToken: string,
  payload: MessagePayload | string, opts: { ephemeral?: boolean } = {}): Promise<RawMessage> {
  checkIds(applicationId, interactionToken);
  const p = safe(typeof payload === 'string' ? { content: payload } : { ...payload });
  if (opts.ephemeral) p.flags = (p.flags ?? 0) | 64;
  return rest.post<RawMessage>(`/webhooks/${applicationId}/${interactionToken}`, p, { auth: false });
}
