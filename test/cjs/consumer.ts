// Compiled as CommonJS by run.cjs (node10 and node16 resolution): the package's types must resolve.
import { splitForDiscord, NO_MENTIONS, textContainer, type ChunkOptions } from '@chattelapin/discord-agent-kit/bot';
import { createDiscordRest, executeWebhook, type DiscordRest } from '@chattelapin/discord-agent-kit/rest';
import { createKeyedQueue } from '@chattelapin/discord-agent-kit/util';
import { main } from '@chattelapin/discord-agent-kit/reader';

const pieces: string[] = splitForDiscord('hello', 1900);
const opts: ChunkOptions = { allowedMentions: NO_MENTIONS };
const rest: DiscordRest = createDiscordRest({});
const queue = createKeyedQueue();
void [pieces, opts, rest, queue, textContainer('x'), executeWebhook, main];
