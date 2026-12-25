// Compile-only check: the helpers accept real discord.js objects without casts.
// Not run by the tests (no *.test.ts suffix); `npm run type-check` covers it.
import { EmbedBuilder, Events, type MessageCreateOptions } from 'discord.js';
import type { ButtonInteraction, ChatInputCommandInteraction, Client, Message, MessageReaction, PartialMessageReaction, TextChannel } from 'discord.js';
import * as k from '../src/bot/index.js';
import * as shot from '../src/shot/index.js';

export async function usage(client: Client, message: Message, button: ButtonInteraction, command: ChatInputCommandInteraction, channel: TextChannel, reaction: MessageReaction | PartialMessageReaction) {
  await k.replyInChunks(message, 'text', { fences: true });
  await k.sendInChunks(channel, 'text');
  await k.sendTo(client, '1', k.v2Payload([k.textContainer('hi')]), { silent: true });
  await k.dmOrReply(message, 'dm', 'reply');
  await k.sendDM(message.author, 'hi');
  const stop = k.keepTyping(channel);
  stop();
  const p = await k.startProgress(message, { text: '…' });
  await p.done(k.v2Payload([k.textContainer('done')], { files: [] }));
  await p.fail('x'.repeat(5000), { overflow: 'reply', onOverflowError: e => k.errorMessage(e) });
  const steps = k.createSteps('Working', ['One', 'Two'], text => p.update(text), { dimOthers: true });
  steps.start(0);
  if (!(await k.settleMessage(channel, '1', 'Answered on the web', { components: [] }))) console.warn('gone');
  await k.settleMessage(channel, '1', 'Done', { componentsV2: true, embeds: [] });
  await steps.close();
  const quiet = await k.replyQuietly(message, { content: 'hi', allowedMentions: k.NO_MENTIONS_EXCEPT_REPLY });
  quiet?.edit('edited');
  await k.replyQuietly(message, 'hi', { allowedMentions: k.mentionOnly([message.author.id], { repliedUser: true }) });
  await message.reply(k.v2Payload([k.container([k.text('a'), k.actionRow([k.button({ customId: 'x', label: 'X' })])])]));
  await channel.send({ content: 'hi', components: k.buttonRows([k.button({ customId: 'x' })]) });
  await k.handleComponent(button, { run: async () => ({ text: 'ok' }), errorText: 'failed' });
  await k.replySafely(command, 'hi');
  await k.answerInChunks(command, async () => 'long', { fences: true, onError: e => console.warn(k.describeDiscordError(e)) });
  await k.answerInChunks(button, () => 'long');
  client.once(Events.ClientReady, c => {
    k.addCommands(c.rest, { applicationId: c.application.id, guildId: 'G', commands: [{ name: 'ping', description: 'Ping' }] }).catch(console.error);
  });
  await k.promptModal(button, { title: 't', fields: [{ id: 'a', label: 'A' }] });
  await k.promptModal(command, { title: 't', fields: [] });
  const route = k.createInteractionRouter({ commands: { ping: i => i.reply('pong') } });
  client.on('interactionCreate', route);
  k.installLifecycle(client);
  k.displayNameOf(message);
  k.displayNameOf(command);
  await k.resolvePartials(reaction);
  k.hasOwnReaction(message, '✅');
  k.pickAttachments(message, { accept: k.IMAGES });
  for (const a of message.attachments.values()) await k.downloadAttachment(a, { maxBytes: 1 });
  for await (const m of k.iterateMessages(channel, { limit: 10 })) m.content.toString();
  const conv = await k.fetchConversation(message);
  conv.messages[0]?.content.toString();
  const quota = k.createQuota({ max: 6, totalMax: 60, periodOf: t => new Date(t).toISOString().slice(0, 10) });
  quota.restore(await k.readJsonFile<unknown>('quota.json', { empty: () => quota.snapshot() }));
  const r = quota.reserve(message.author.id, { cost: 2 });
  if (!r.ok) await k.replyQuietly(message, r.reason === 'key' ? `left: ${r.remaining}` : 'busy today');
  else quota.refund(message.author.id, 2, { period: r.period });
  await k.writeFileAtomic('quota.json', JSON.stringify(quota.snapshot()));
  const res = await k.retryWhileRefused(() => fetch('http://127.0.0.1:3000/events', { method: 'POST' }), {
    onRetry: ({ attempt, waitMs, error }) => console.warn(attempt, waitMs, k.isConnectionRefused(error)),
  });
  res.status.toFixed();
}

export async function shotUsage(message: MessageCreateOptions) {
  const { png, problems } = await shot.shootMessage([message, { embeds: [new EmbedBuilder().setTitle('t')] }], { width: 390 });
  png.byteLength.toFixed();
  problems.join();
}
