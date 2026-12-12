# Changelog

## Unreleased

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
