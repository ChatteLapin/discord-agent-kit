# Changelog

## 0.9.0 — 2026-12-27

- rest: `executeWebhook` sends components with `with_components=true`. Discord ignores them without it on a webhook that no application owns, so a link button silently went missing. Buttons and selects that call back still need a webhook of an application; on others Discord may now refuse the message.
- Bundles leave out what is not used (`sideEffects` in package.json): a service that only sends no longer pulls in `node:crypto`, which some edge runtimes do not have.

## 0.8.0 — 2026-12-26

Nothing needs changing in calling code.

- bot: `answerInChunks(interaction, run, opts?)` answers a slash command whose text takes a while to make or may be too long for one message: it acknowledges at once, runs the work and shows the text in pieces, all with the same visibility (ephemeral by default). A failure shows `errorText` without overwriting pieces already sent. Never throws.
- bot: `addCommands(rest, { applicationId, guildId?, commands })` adds or updates slash commands and leaves the others alone. `registerCommands` still replaces the whole set.
- README: what to check in a command that shows private data.

## 0.7.0 — 2026-12-24

- shot: new `discord-shot` command and `/shot` entry point: a picture (PNG) of a message before it is sent. Takes Markdown or the payload (content, embeds, buttons and selects, Components V2, files), dark or light, any width, and long text split into several messages. Reports the characters of each message and why Discord would refuse it. Uses an installed Chromium or Chrome over a pipe; no token, no network, no npm dependency.

## 0.6.0 — 2026-12-24

Fixes from a full review. Nothing needs changing in calling code.

- bot: `splitForDiscord(text, { fences: true })` counts ``` anywhere in a line, as Discord does. A block opened and closed on one line no longer turns the following text into code, no empty block is left at a cut, and an unpaired ``` inside a line is plain text.
- bot: `splitForDiscord` ends when an emoji is longer than the limit (`limit: 1` looped forever).
- bot: `handleComponent` on Components V2 messages brings back buttons that were inside a container or a section, and runs the work even when neither the acknowledgement nor the busy text could be shown.
- bot: `startProgress` adds the success reaction only when `done()` could show the result, and removes a custom emoji used as the working reaction. `removeOwnReaction` / `hasOwnReaction` accept custom emoji (`<:name:id>`).
- bot: `retryWithoutFiles` no longer sends again after a timeout, a lost connection or a 5xx: the message may have been posted. The new `mayHaveArrived(err)` is the check it uses.
- bot: `sendTo`, `dmOrReply` and `createSteps` keep their promise not to throw (or stop drawing) when a logging callback throws.
- bot: `downloadAttachment` closes the connection when it returns without reading the body.
- bot: `mentionOnly` drops repeated IDs, `select` keeps `min_values` within the options, `iterateMessages({ limit: 0 })` yields nothing.
- util: `createRateLimiter` gives the right `retryAt` when both the gap and the window refuse, keeps a gap longer than the window, and no longer returns NaN for `max: 0`.
- util: `writeFileAtomic` can write names up to the file system's limit; two readers quarantining the same corrupt file both get `empty()`.
- rest: a connection that breaks while the body arrives is handled like any network error (retried when safe, then `DiscordHTTPError`). `maxAgeSeconds: NaN` keeps the default timestamp check.
- reader: `--save-images` refuses a directory where git would not ignore the pictures themselves (`shots/*` with `!shots/*.png`), or where git fails for any reason other than "not a git repository".
- reader: pictures of forwarded messages are saved too.
- reader: a person whose display name contains "(webhook)" or "(bot)" is marked "(user)" at the end.
- reader: redacts secrets quoted as in JSON and webhook URLs with an API version; removes U+061C and the invisible tag characters (U+E0000–E007F); the size limit counts indents; an empty `--since` is an error.

## 0.5.3 — 2026-12-22

- bot, rest: `settleMessage(channel, messageId, text, opts?)` (REST: `settleMessage(rest, channelId, messageId, text, opts?)`) closes a question that was answered somewhere else (a web page, another command). The text becomes the outcome, clipped to the limit, and the components are removed, or replaced by `opts.components`. Nobody is pinged. `componentsV2: true` puts the text in a container for Components V2 messages; `embeds` replaces the embeds (left alone by default). Returns false when the message cannot be edited any more (`SETTLE_GONE_CODES`: unknown message or channel, missing access or permissions, archived or locked thread); other errors throw.
- bot: `DiscordErrorCode.ThreadArchived` (50083) and `ThreadLocked` (160005).

## 0.5.2 — 2026-12-22

- bot: `createSteps` takes `dimOthers: true`: steps that are neither in progress nor failed are drawn in Discord's small grey text (`-# `), so the current step stands out. Nothing is dimmed before the first start or once every step has finished without a failure. Off by default.

## 0.5.1 — 2026-12-13

- util: `retryWhileRefused(fn, opts)` runs `fn` again only while the connection is refused (2, 4, 8, 10, 10 s by default), for calls to a service that restarts now and then. A refused connection never reached the server, so this is safe for a POST too; any other error (timeout, 5xx, reset) is passed on at once. `isConnectionRefused(err)` is the check it uses, looking through `cause` and `AggregateError`.

## 0.5.0 — 2026-12-13

- util: `createQuota({ max, totalMax?, periodOf })` for fixed-period limits ("6 a day per user, 60 a day in all"). `reserve(key, { cost })` takes several units at once and checks both limits (a refusal says which, takes nothing, and tells how many remain); `refund(key, n, { period })` gives units back to both, never below zero and not across periods (`period` is required, so work ending after the period changed cannot give back new units); `snapshot()` / `restore()` save the current period as plain JSON so restarts keep the counts (`restore` merges with use since start, larger wins; a malformed state throws). Unlike `createRateLimiter` there is no `at` override and refusals carry `reason` / `resetsAt` instead of `retryAfterMs`.

## 0.4.1 — 2026-12-13

- util: `writeFileAtomic` now runs writes to the same path one after another, in call order. Before, two quick writes could finish out of order and leave the older contents in place.
- util: `writeFileAtomicSync` and `readJsonFileSync`, with the same options. Use them when nothing else may run in between (right before exiting, or when other code appends to the same file). Do not mix sync and async writes for one path.

## 0.4.0 — 2026-12-13

- bot: `startProgress` `done()` / `fail()` take `overflow: 'reply'`: a text result longer than one message is split, the first piece goes into the progress reply and the rest follow as replies. A failed continuation stops and is reported to `onOverflowError`; the call still returns true, so a retry cannot post the result twice.
- bot: `NO_MENTIONS_EXCEPT_REPLY`, and `mentionOnly(ids, { repliedUser: true })`, for "no pings in the text, but keep the reply notification".
- bot: `replyQuietly(message, payload, { onError })` replies without throwing and returns the reply or null.
- bot: `describeDownloadFailure(result)` turns a failed download (or a `pickAttachments` rejection) into a short reason for logs.
- util: `errorMessage` is now in `/util` as well (still exported from `/bot`).
- util: `createBusyKeys()` refuses work while the same key is being handled (unlike `createKeyedQueue`, which waits). Optional `maxHoldMs` frees a key held by a task that never settles.
- util: `writeFileAtomic(path, data)` writes through a temporary file and rename, with mode 600 (directories 700) by default.
- util: `readJsonFile(path, { empty, validate, onCorrupt })` reads a state file: missing gives `empty()`, a corrupt one throws `JsonFileError`, or gives `empty()`, optionally after moving the file aside.
- docs: CONTRIBUTING's scope is "useful to bots in general", not "used by more than one bot today", with a small surface.

## 0.3.2 — 2026-12-12

- bot: `startProgress` takes its reaction back off when the first reply fails (the message no longer looks busy forever), then throws as before.

## 0.3.1 — 2026-12-12

- rest: `editMessage` takes `files` (a multipart PATCH; the message's attachments are replaced by them).
- util: `readSecretFile` reads a token or key file, refusing one looser than 600 or empty; `SecretFileError` never contains the secret.
- docs: install as a devDependency when your app is bundled (esbuild and the like), so production machines need no install.

## 0.3.0 — 2026-12-12

- package: CommonJS build alongside ESM. `exports` has `import` and `require` conditions (with types for each), and `typesVersions` lets TypeScript projects on `"moduleResolution": "node"` (node10) find the types. The `discord-read` CLI stays ESM.
- rest: new `./rest` entry point for Discord over plain HTTP without a gateway connection or discord.js — a REST client (rate limits, retries, timeout, token-free errors), messages and chunked sending, webhooks, and HTTP interactions (Ed25519 signature check, response bodies, follow-ups).
- reader: stop quietly when the output pipe closes early (`discord-read x | head`) instead of crashing with EPIPE.

## 0.2.0 — 2026-12-12

- bot: helpers extracted from two production bots — text (limits, clip, split with fences and word breaks), mentions and snowflakes, Discord error helpers with token redaction, Components V2 and action row builders, sending (chunks, channels by ID, DMs, typing), reactions, progress replies and step lists, interactions (router, safe replies, component handling, modals, command registration), attachments (pick, limited download), history paging, rate limiter, per-key queue, process lifecycle.
- package: `./util` entry point for the parts that are not about Discord.

## 0.1.0 — 2026-12-12

- reader: `discord-read`, a read-only, allowlisted Discord reader for AI agents (TypeScript port of an internal tool).
- bot: startProgress, removeOwnReaction, splitForDiscord, replyInChunks, Components V2 helpers.
