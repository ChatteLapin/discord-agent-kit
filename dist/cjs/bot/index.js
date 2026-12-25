"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.settleMessage = exports.SETTLE_GONE_CODES = void 0;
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
__exportStar(require("./text.js"), exports);
__exportStar(require("./mentions.js"), exports);
__exportStar(require("./errors.js"), exports);
__exportStar(require("./components.js"), exports);
__exportStar(require("./send.js"), exports);
var settle_js_1 = require("./settle.js");
Object.defineProperty(exports, "SETTLE_GONE_CODES", { enumerable: true, get: function () { return settle_js_1.SETTLE_GONE_CODES; } });
Object.defineProperty(exports, "settleMessage", { enumerable: true, get: function () { return settle_js_1.settleMessage; } });
__exportStar(require("./reactions.js"), exports);
__exportStar(require("./progress.js"), exports);
__exportStar(require("./interactions.js"), exports);
__exportStar(require("./attachments.js"), exports);
__exportStar(require("./history.js"), exports);
__exportStar(require("./util.js"), exports);
__exportStar(require("./lifecycle.js"), exports);
