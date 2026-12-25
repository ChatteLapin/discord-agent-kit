/**
 * Helpers for discord.js bots (discord.js 14, used for types only — no runtime import).
 *
 * - text: DISCORD_LIMITS, clip, splitForDiscord
 * - mentions: NO_MENTIONS, mentionOnly, mentionUser, snowflakes, displayNameOf
 * - errors: DiscordErrorCode, hasDiscordCode, describeDiscordError (token-safe)
 * - components: JSON builders for Components V2 and action rows, v2Payload
 * - send: replyInChunks, sendInChunks, sendTo, sendDM, dmOrReply, replyQuietly, keepTyping
 * - settle: settleMessage (close a question answered elsewhere)
 * - reactions: removeOwnReaction, reactSafely, hasOwnReaction, resolvePartials
 * - progress: startProgress (reply now, update, then result), createSteps (step list)
 * - interactions: customId, replySafely, answerInChunks, createInteractionRouter, handleComponent, promptModal, registerCommands, addCommands
 * - attachments: pickAttachments, downloadAttachment (size/type/time limits), describeDownloadFailure
 * - history: iterateMessages, fetchConversation
 * - util: createRateLimiter, createQuota, createKeyedQueue, createBusyKeys, errorMessage, readSecretFile, writeFileAtomic(Sync), readJsonFile(Sync), retryWhileRefused, isConnectionRefused
 * - lifecycle: installLifecycle (error listeners, clean shutdown)
 *
 * Messages never ping anyone unless the caller opts in.
 */
export * from './text.js';
export * from './mentions.js';
export * from './errors.js';
export * from './components.js';
export * from './send.js';
export { SETTLE_GONE_CODES, settleMessage, type SettleOptions } from './settle.js';
export * from './reactions.js';
export * from './progress.js';
export * from './interactions.js';
export * from './attachments.js';
export * from './history.js';
export * from './util.js';
export * from './lifecycle.js';
