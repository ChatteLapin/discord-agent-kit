import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from 'discord.js';
import * as k from '../src/bot/index.js';

/** A Discord API error as discord.js shapes it. */
function apiError(code: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`api error ${code}`), { code, status: 400, ...extra });
}

describe('text', () => {
  test('clip keeps short text, adds an ellipsis, never splits an emoji', () => {
    assert.equal(k.clip('hello', 5), 'hello');
    assert.equal(k.clip('hello world', 6), 'hello…');
    assert.equal(k.clip('hello world', 6, { ellipsis: '' }), 'hello ');
    assert.equal(k.clip('ab😀cd', 4), 'ab…');
    assert.throws(() => k.clip('x', -1), RangeError);
  });

  test('splitForDiscord drops blank pieces', () => {
    assert.deepEqual(k.splitForDiscord('abc\n', 3), ['abc']);
    assert.deepEqual(k.splitForDiscord('\nabc', 3), ['abc']);
    assert.deepEqual(k.splitForDiscord(''), ['']);
  });

  test('splitForDiscord can break at spaces', () => {
    assert.deepEqual(k.splitForDiscord('aaaa bbbb cccc', { limit: 10, wordBreak: true }), ['aaaa bbbb ', 'cccc']);
    assert.deepEqual(k.splitForDiscord('aaaa bbbb cccc', { limit: 10 }), ['aaaa bbbb ', 'cccc']);
    assert.deepEqual(k.splitForDiscord('aaaaaaaa bb', { limit: 10, wordBreak: true }), ['aaaaaaaa ', 'bb']);
  });

  test('splitForDiscord closes and reopens code fences', () => {
    const body = ['```ts', ...Array.from({ length: 30 }, (_, i) => `const v${i} = ${i};`), '```', 'after'].join('\n');
    const pieces = k.splitForDiscord(body, { limit: 200, fences: true });
    assert.ok(pieces.length > 1);
    for (const p of pieces) {
      assert.ok(p.length <= 200, `${p.length}`);
      const fences = p.split('\n').filter(l => l.startsWith('```')).length;
      assert.equal(fences % 2, 0, p);
    }
    assert.ok(pieces[1]!.startsWith('```ts\n'));
    assert.ok(pieces.at(-1)!.endsWith('after'));
  });
});

describe('mentions and snowflakes', () => {
  test('mentionOnly keeps valid IDs only and never pings the replied author', () => {
    assert.deepEqual(k.mentionOnly(['123456789012345678', 'nope']), { parse: [], users: ['123456789012345678'], repliedUser: false });
    assert.deepEqual(k.mentionUser('x', 'Alice').text, 'Alice');
    assert.deepEqual(k.mentionUser('123456789012345678', 'Alice').text, '<@123456789012345678>');
  });

  test('snowflake and date convert both ways', () => {
    const d = new Date('2024-01-02T03:04:05.678Z');
    const id = k.dateToSnowflake(d);
    assert.equal(k.snowflakeToDate(id).toISOString(), d.toISOString());
    assert.equal(k.dateToSnowflake(0), '0');
    assert.equal(k.compareSnowflakes('99', '100'), -1);
  });

  test('displayNameOf prefers the server name, then the global name, then the username', () => {
    assert.equal(k.displayNameOf({ member: { displayName: 'Nick' }, author: { username: 'u', globalName: 'G' } }), 'Nick');
    assert.equal(k.displayNameOf({ member: null, user: { username: 'u', globalName: 'G' } }), 'G');
    assert.equal(k.displayNameOf({ member: { nick: null }, user: { username: 'u', global_name: null } }), 'u');
    assert.deepEqual(k.nameCandidates({ username: 'u', globalName: 'u' }, { nickname: 'N' }), ['N', 'u']);
  });
});

describe('errors', () => {
  test('codes are read from discord.js errors and raw errors', () => {
    assert.equal(k.discordErrorCode(apiError(10062)), 10062);
    assert.equal(k.discordErrorCode({ rawError: { code: 50007 } }), 50007);
    assert.equal(k.discordErrorCode(new Error('x')), undefined);
    assert.ok(k.hasDiscordCode(apiError(50013), k.DiscordErrorCode.MissingPermissions));
  });

  test('describeDiscordError removes webhook and interaction tokens', () => {
    const info = k.describeDiscordError(apiError(10015, {
      method: 'POST',
      url: 'https://discord.com/api/v10/webhooks/123/SECRET-TOKEN/messages/1?wait=true',
      message: 'failed https://discord.com/api/v10/interactions/456/aW50ZXJhY3Rpb24/callback',
    }));
    assert.equal(info.url, 'https://discord.com/api/v10/webhooks/123/[token]/messages/1?wait=true');
    assert.ok(!info.message.includes('aW50ZXJhY3Rpb24'));
    assert.equal(info.code, 10015);
    assert.equal(k.describeDiscordError('plain').message, 'plain');
  });
});

describe('components', () => {
  test('labels are clipped, empty rows are null, rows hold five buttons', () => {
    const b = k.button({ customId: 'a', label: 'x'.repeat(100), style: 'primary', emoji: '👍' });
    assert.equal((b.label as string).length, 80);
    assert.equal(b.style, 1);
    assert.deepEqual(b.emoji, { name: '👍' });
    assert.equal(k.actionRow([null, false]), null);
    const rows = k.buttonRows(Array.from({ length: 12 }, (_, i) => k.button({ customId: `b${i}`, label: `${i}` })));
    assert.deepEqual(rows.map(r => (r.components as unknown[]).length), [5, 5, 2]);
    assert.throws(() => k.button({ customId: 'x'.repeat(101) }), RangeError);
  });

  test('select checks values instead of clipping them', () => {
    const s = k.select({ customId: 's', options: Array.from({ length: 30 }, (_, i) => ({ label: `L${i}`, value: `v${i}` })), maxValues: 40 });
    assert.equal((s.options as unknown[]).length, 25);
    assert.equal(s.max_values, 25);
    assert.throws(() => k.select({ customId: 's', options: [{ label: 'a', value: 'v' }, { label: 'b', value: 'v' }] }), /duplicate/);
    assert.throws(() => k.select({ customId: 's', options: [{ label: 'a', value: 'v'.repeat(101) }] }), RangeError);
  });

  test('v2Payload sets the flag, keeps extra flags, drops empty parts and turns mentions off', () => {
    const p = k.v2Payload([k.container([k.text('hi'), null, k.separator()]), null], { flags: k.SUPPRESS_NOTIFICATIONS, files: [] }) as unknown as {
      flags: number;
      components: Array<{ toJSON(): unknown }>;
      allowedMentions: unknown;
      files: unknown[];
    };
    assert.equal(p.flags, k.IS_COMPONENTS_V2 | k.SUPPRESS_NOTIFICATIONS);
    assert.equal(p.components.length, 1);
    assert.deepEqual(p.components[0]!.toJSON(), { type: 17, components: [{ type: 10, content: 'hi' }, { type: 14, divider: true, spacing: 1 }] });
    assert.deepEqual(p.allowedMentions, k.NO_MENTIONS);
    assert.deepEqual(p.files, []);
  });

  test('gallery and section', () => {
    const g = k.gallery(Array.from({ length: 12 }, (_, i) => ({ url: `attachment://${i}.png`, description: 'd'.repeat(2000) })));
    const items = g.items as Array<{ description: string }>;
    assert.equal(items.length, 10);
    assert.equal(items[0]!.description.length, 1024);
    const s = k.section(['a', 'b', 'c', 'd'], k.thumbnail('attachment://x.png'));
    assert.equal((s.components as unknown[]).length, 3);
  });
});

/** A fake channel/message pair that records what was sent. */
function fakeChat(opts: { rejectFilesOnce?: boolean } = {}) {
  const sent: Array<{ via: string; body: Record<string, unknown> }> = [];
  let reject = opts.rejectFilesOnce ?? false;
  const make = (via: string) => async (body: Record<string, unknown>) => {
    if (reject && body.files) {
      reject = false;
      throw new Error('too large');
    }
    sent.push({ via, body });
    return { id: String(sent.length) } as unknown as Message;
  };
  const channel = { send: make('send'), isSendable: () => true };
  const message = { reply: make('reply'), channel };
  return { sent, channel, message };
}

describe('send', () => {
  test('settleMessage: text becomes the outcome, buttons go, nobody is pinged; gone messages give false', async () => {
    const edits: [string, any][] = [];
    let fail: unknown = null;
    const channel = { messages: { async edit(id: string, o: any) { if (fail) throw fail; edits.push([id, o]); return {}; } } };
    assert.equal(await k.settleMessage(channel, '42', 'Answered on the web: yes'), true);
    assert.deepEqual(edits[0], ['42', { content: 'Answered on the web: yes', components: [], allowedMentions: k.NO_MENTIONS }]);
    assert.equal('settleBody' in k, false);
    await k.settleMessage(channel, '42', 'x'.repeat(2500));
    assert.equal(edits[1]![1].content.length, 2000);
    const row = k.actionRow([k.button({ customId: 'undo', label: 'Undo' })]);
    await k.settleMessage(channel, '42', 'Done', { componentsV2: true, components: [row] });
    assert.equal(edits[2]![1].flags, k.IS_COMPONENTS_V2);
    assert.equal(edits[2]![1].content, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(edits[2]![1].components)), JSON.parse(JSON.stringify([k.textContainer('Done'), row])));
    for (const code of [10008, 10003, 50001, 50013]) {
      fail = Object.assign(new Error('gone'), { code });
      assert.equal(await k.settleMessage(channel, '42', 'late'), false);
    }
    fail = Object.assign(new Error('rate limited'), { status: 429 });
    await assert.rejects(k.settleMessage(channel, '42', 'late'), /rate limited/);
  });

  test('replyInChunks: files on the first piece, retry without them, continue in the channel', async () => {
    const c = fakeChat({ rejectFilesOnce: true });
    const rejected: unknown[] = [];
    await k.replyInChunks(c.message, 'aaa\nbbb\nccc', { limit: 7, files: ['f'], retryWithoutFiles: true, onFilesRejected: e => rejected.push(e), continuation: 'send', silent: true });
    assert.equal(rejected.length, 1);
    assert.deepEqual(c.sent.map(s => [s.via, s.body.content, 'files' in s.body, s.body.flags]), [
      ['reply', 'aaa\nbbb', false, k.SUPPRESS_NOTIFICATIONS],
      ['send', 'ccc', false, k.SUPPRESS_NOTIFICATIONS],
    ]);
    assert.deepEqual(c.sent[0]!.body.allowedMentions, k.NO_MENTIONS);
  });

  test('replyInChunks: without retryWithoutFiles a rejected file is an error', async () => {
    const c = fakeChat({ rejectFilesOnce: true });
    await assert.rejects(k.replyInChunks(c.message, 'x', { files: ['f'] }), /too large/);
  });

  test('allowedMentions per piece pings once', async () => {
    const c = fakeChat();
    await k.sendInChunks(c.channel, 'aaa\nbbb', { limit: 3, allowedMentions: i => (i === 0 ? k.mentionOnly(['123456789012345678']) : k.NO_MENTIONS) });
    assert.deepEqual(c.sent.map(s => s.body.allowedMentions), [k.mentionOnly(['123456789012345678']), k.NO_MENTIONS]);
  });

  test('replyInChunks keeps the caller mention setting', async () => {
    const c = fakeChat();
    await k.replyInChunks(c.message, 'hi', { allowedMentions: { parse: [] } });
    assert.deepEqual(c.sent[0]!.body.allowedMentions, { parse: [] });
  });

  test('sendTo: silent, mentions, and null instead of throwing', async () => {
    const c = fakeChat();
    const client = { channels: { fetch: async (id: string) => (id === '1' ? c.channel : null) } } as never;
    assert.ok(await k.sendTo(client, '1', 'hello', { silent: true, mentionUsers: ['123456789012345678'] }));
    assert.equal(c.sent[0]!.body.flags, k.SUPPRESS_NOTIFICATIONS);
    assert.deepEqual(c.sent[0]!.body.allowedMentions, k.mentionOnly(['123456789012345678']));
    const errors: unknown[] = [];
    assert.equal(await k.sendTo(client, '2', 'hello', { onError: e => errors.push(e) }), null);
    assert.equal(errors.length, 1);
    assert.ok(errors[0] instanceof k.NotSendableChannelError);
    assert.equal((errors[0] as k.NotSendableChannelError).code, 'NOT_SENDABLE');
  });

  test('dmOrReply falls back to a reply only when DMs are closed', async () => {
    const replies: unknown[] = [];
    const msg = (code: number) => ({
      author: { send: async () => { throw apiError(code); } },
      reply: async (b: unknown) => { replies.push(b); return {} as Message; },
    });
    assert.equal(await k.dmOrReply(msg(50007), 'dm', 'reply'), 'reply');
    assert.equal(await k.dmOrReply(msg(50013), 'dm', 'reply'), null);
    assert.equal(replies.length, 1);
    const codes: Array<number | undefined> = [];
    assert.equal(await k.dmOrReply(msg(50013), 'dm', 'reply', { fallbackOn: 'any', onDmError: (_e, c) => codes.push(c) }), 'reply');
    assert.deepEqual(codes, [50013]);
    const ok = { author: { send: async () => ({}) as Message }, reply: async () => ({}) as Message };
    assert.equal(await k.dmOrReply(ok, 'dm', 'reply'), 'dm');
  });

  test('keepTyping repeats until stopped', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    let n = 0;
    const stop = k.keepTyping({ sendTyping: async () => { n++; } }, { everyMs: 100, maxMs: 1000 });
    t.mock.timers.tick(250);
    assert.equal(n, 3);
    stop();
    t.mock.timers.tick(500);
    assert.equal(n, 3);
  });
});

describe('progress', () => {
  function fakeMessage() {
    const log: string[] = [];
    const reactions = new Map<string, { me: boolean; users: { remove(): Promise<void> } }>();
    const message = {
      client: { user: { id: '1' } },
      reactions: { cache: reactions },
      async react(e: string) {
        log.push(`react ${e}`);
        reactions.set(e, { me: true, users: { async remove() { log.push(`unreact ${e}`); reactions.delete(e); } } });
      },
      async reply() {
        return { async edit() { log.push('edit'); } };
      },
    };
    return { message: message as unknown as Message, log };
  }

  test('success reaction and marks after finishing', async () => {
    const f = fakeMessage();
    const p = await k.startProgress(f.message, { text: '…', successReaction: '✅' });
    await p.done('ok');
    assert.equal(await p.mark('📝'), true);
    assert.deepEqual(f.log, ['react ⏳', 'edit', 'unreact ⏳', 'react ✅', 'react 📝']);
    assert.ok(k.hasOwnReaction(f.message, '✅'));
  });

  test('createSteps renders steps with durations and batches quick changes', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let clock = 0;
    const renders: string[] = [];
    const s = k.createSteps('Working', ['One', 'Two'], async txt => { renders.push(txt); }, { now: () => clock });
    s.start(0);
    await Promise.resolve();
    clock = 2000;
    s.start(1, '1 / 3');
    s.note(1, '2 / 3');
    assert.equal(s.text(), 'Working\n✅ One (2 s)\n⏳ Two (2 / 3)');
    await s.flush();
    s.fail(1, 'stopped');
    await s.close();
    t.mock.timers.tick(5000);
    assert.equal(renders.at(-1), 'Working\n✅ One (2 s)\n⏳ Two (2 / 3)');
    // start(0) and start(1) render at once (far enough apart); note() waits for the gap and flush() draws it
    assert.equal(renders.length, 3);
    assert.equal(renders[1], 'Working\n✅ One (2 s)\n⏳ Two (1 / 3)');
  });

  test('createSteps dimOthers: only the steps in progress or failed stay full size', () => {
    let clock = 0;
    const s = k.createSteps('Working', ['One', 'Two', 'Three'], async () => {}, { dimOthers: true, formatDuration: null, now: () => clock });
    assert.equal(s.text(), 'Working\n⬜ One\n⬜ Two\n⬜ Three');
    s.start(0);
    assert.equal(s.text(), 'Working\n⏳ One\n-# ⬜ Two\n-# ⬜ Three');
    s.start(1, '2 / 3');
    assert.equal(s.text(), 'Working\n-# ✅ One\n⏳ Two (2 / 3)\n-# ⬜ Three');
    s.fail(1, 'stopped');
    s.skip(2);
    assert.equal(s.text(), 'Working\n-# ✅ One\n⚠️ Two (stopped)\n-# ➖ Three');
    const ok = k.createSteps('Done', ['A', 'B'], async () => {}, { dimOthers: true, formatDuration: null, now: () => clock });
    ok.start(0);
    ok.start(1);
    ok.done(1);
    assert.equal(ok.text(), 'Done\n✅ A\n✅ B');
    // off by default
    const plain = k.createSteps('T', ['A', 'B'], async () => {}, { now: () => clock });
    plain.start(0);
    assert.equal(plain.text(), 'T\n⏳ A\n⬜ B');
  });

  test('createSteps options: icons and no durations; render errors are reported', async () => {
    const errors: unknown[] = [];
    const s = k.createSteps('T', ['A'], async () => { throw new Error('nope'); }, {
      icons: { done: '[x]' }, formatDuration: null, onRenderError: e => errors.push(e), now: () => 5000,
    });
    s.done(0);
    await s.flush();
    assert.equal(s.text(), 'T\n[x] A');
    assert.equal(errors.length, 1);
  });
});

describe('interactions', () => {
  test('customId and parseCustomId', () => {
    assert.equal(k.customId('vote', 12, 'yes'), 'vote:12:yes');
    assert.deepEqual(k.parseCustomId('vote:12:yes', 'vote'), ['12', 'yes']);
    assert.deepEqual(k.parseCustomId('vote', 'vote'), []);
    assert.equal(k.parseCustomId('voter:1', 'vote'), null);
    assert.throws(() => k.customId('a', 'b:c'), RangeError);
    assert.throws(() => k.customId('a', 'x'.repeat(100)), RangeError);
  });

  function fakeInteraction(kind: 'command' | 'button', opts: { name?: string; customId?: string; replied?: boolean; failReply?: boolean } = {}) {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const i = {
      commandName: opts.name ?? '',
      customId: opts.customId ?? '',
      replied: opts.replied ?? false,
      deferred: false,
      isChatInputCommand: () => kind === 'command',
      isAutocomplete: () => false,
      isContextMenuCommand: () => false,
      isButton: () => kind === 'button',
      isAnySelectMenu: () => false,
      isModalSubmit: () => false,
      async reply(b: Record<string, unknown>) { if (opts.failReply) throw apiError(10062); calls.push(['reply', b]); },
      async followUp(b: Record<string, unknown>) { calls.push(['followUp', b]); },
    };
    return { i, calls };
  }

  test('replySafely picks reply or followUp, ephemeral by default, never throws', async () => {
    const a = fakeInteraction('command');
    assert.equal(await k.replySafely(a.i, 'hi'), true);
    assert.deepEqual(a.calls, [['reply', { content: 'hi', allowedMentions: k.NO_MENTIONS, flags: k.EPHEMERAL }]]);
    const b = fakeInteraction('command', { replied: true });
    await k.replySafely(b.i, { content: 'x' }, { ephemeral: false });
    assert.deepEqual(b.calls, [['followUp', { content: 'x', allowedMentions: k.NO_MENTIONS }]]);
    const c = fakeInteraction('command', { failReply: true });
    assert.equal(await k.replySafely(c.i, 'hi'), false);
  });

  test('router dispatches by name and longest prefix, and answers errors', async () => {
    const hits: string[] = [];
    const errors: unknown[] = [];
    const route = k.createInteractionRouter({
      commands: { ping: () => { hits.push('ping'); }, boom: () => { throw new Error('boom'); } },
      buttons: { 'a:': () => { hits.push('a'); }, 'a:b:': () => { hits.push('ab'); } },
      onError: e => errors.push(e),
      onUnhandled: () => hits.push('unhandled'),
    });
    await route(fakeInteraction('command', { name: 'ping' }).i as never);
    await route(fakeInteraction('button', { customId: 'a:b:1' }).i as never);
    await route(fakeInteraction('button', { customId: 'a:1' }).i as never);
    await route(fakeInteraction('button', { customId: 'zzz' }).i as never);
    const boom = fakeInteraction('command', { name: 'boom' });
    await route(boom.i as never);
    assert.deepEqual(hits, ['ping', 'ab', 'a', 'unhandled']);
    assert.equal(errors.length, 1);
    assert.equal(boom.calls[0]![1].content, 'Something went wrong.');
  });

  test('router ignores expired interactions', async () => {
    const errors: unknown[] = [];
    const route = k.createInteractionRouter({ commands: { x: () => { throw apiError(10062); } }, onError: e => errors.push(e) });
    const it = fakeInteraction('command', { name: 'x' });
    await route(it.i as never);
    assert.equal(errors.length, 0);
    assert.equal(it.calls.length, 0);
  });

  function fakeComponent(opts: { deferFails?: boolean } = {}) {
    const edits: Array<{ content: string; components: unknown }> = [];
    const original = [{ type: 1, components: [] }];
    const i = {
      message: {
        components: original,
        async edit(b: { content: string; components: unknown }) { edits.push(b); },
      },
      async deferUpdate() { if (opts.deferFails) throw apiError(10062); },
    };
    return { i, edits, original };
  }

  test('handleComponent: busy, result, components kept or cleared', async () => {
    const f = fakeComponent({ deferFails: true });
    const deferErrors: unknown[] = [];
    let deferred = -1;
    const ok = fakeComponent();
    await k.handleComponent(ok.i as never, { run: async () => ({ text: 'x' }), errorText: 'e', onDeferred: ms => { deferred = ms; } });
    assert.ok(deferred >= 0);
    const r = await k.handleComponent(f.i as never, {
      run: async () => ({ text: 'Saved', components: 'keep' }),
      errorText: 'Failed',
      onDeferError: e => deferErrors.push(e),
    });
    assert.equal(r, 'done');
    assert.equal(deferErrors.length, 1);
    assert.deepEqual(f.edits.map(e => [e.content, e.components]), [['⏳ Working…', []], ['Saved', f.original]]);
  });

  test('handleComponent: failure shows the error and restores the components', async () => {
    const f = fakeComponent();
    const r = await k.handleComponent(f.i as never, {
      busyText: 'Busy',
      run: async () => { throw new Error('x'); },
      errorText: err => `Failed: ${(err as Error).message}`,
    });
    assert.equal(r, 'failed');
    assert.deepEqual(f.edits.at(-1), { content: 'Failed: x', components: f.original, allowedMentions: k.NO_MENTIONS });
  });

  test('promptModal shows clipped fields and returns the values, or null on timeout', async () => {
    let shown: Record<string, unknown> | undefined;
    const base = {
      id: '42',
      user: { id: '7' },
      async showModal(m: Record<string, unknown>) { shown = m; },
    };
    const submit = { customId: 'modal:42', user: { id: '7' }, fields: { getTextInputValue: (id: string) => `v-${id}` } };
    const ok = await k.promptModal(
      { ...base, async awaitModalSubmit(o: { filter(s: unknown): boolean }) { assert.ok(o.filter(submit)); assert.ok(!o.filter({ ...submit, user: { id: '8' } })); return submit as never; } },
      { title: 't'.repeat(60), fields: [{ id: 'note', label: 'Note', style: 'paragraph', value: 'x'.repeat(5000) }] },
    );
    assert.deepEqual(ok?.values, { note: 'v-note' });
    assert.equal((shown!.title as string).length, 45);
    const input = (shown!.components as Array<{ components: Array<Record<string, unknown>> }>)[0]!.components[0]!;
    assert.equal(input.style, 2);
    assert.equal((input.value as string).length, 4000);
    const none = await k.promptModal({ ...base, async awaitModalSubmit() { throw new Error('time'); } }, { title: 't', fields: [] });
    assert.equal(none, null);
  });

  /** Follows discord.js: deferring and editing change the state, and the visibility is fixed by the defer. */
  function fakeCommand(over: { deferred?: boolean; replied?: boolean; ephemeral?: boolean; refuse?: (name: string, n: number) => boolean } = {}) {
    const calls: Array<[string, unknown]> = [];
    const call = async (name: string, body: unknown) => {
      calls.push([name, body]);
      if (over.refuse?.(name, calls.length)) throw apiError(10062);
    };
    const i = {
      deferred: over.deferred ?? false,
      replied: over.replied ?? false,
      ephemeral: over.ephemeral ?? null,
      reply: (b: unknown) => call('reply', b),
      async deferReply(b: { flags?: unknown }) { await call('deferReply', b); i.deferred = true; i.ephemeral = b.flags === k.EPHEMERAL; },
      async editReply(b: unknown) { await call('editReply', b); i.replied = true; },
      followUp: (b: unknown) => call('followUp', b),
    };
    return { i, calls };
  }
  const quiet = { allowedMentions: k.NO_MENTIONS };
  const hidden = { ...quiet, flags: k.EPHEMERAL };

  test('answerInChunks acknowledges before the work and keeps every piece ephemeral', async () => {
    const { i, calls } = fakeCommand();
    let seen = 0;
    assert.equal(await k.answerInChunks(i, async () => { seen = calls.length; return 'aaaa\nbbbb\ncc'; }, { limit: 5 }), 'done');
    assert.equal(seen, 1);
    assert.deepEqual(calls, [
      ['deferReply', { flags: k.EPHEMERAL }],
      ['editReply', { content: 'aaaa', ...quiet }],
      ['followUp', { content: 'bbbb', ...hidden }],
      ['followUp', { content: 'cc', ...hidden }],
    ]);
  });

  test('answerInChunks follows the visibility the caller deferred with', async () => {
    const own = fakeCommand();
    await k.answerInChunks(own.i, () => 'aa\nbb', { limit: 2, ephemeral: false });
    assert.deepEqual(own.calls, [['deferReply', {}], ['editReply', { content: 'aa', ...quiet }], ['followUp', { content: 'bb', ...quiet }]]);
    const open = fakeCommand({ deferred: true, ephemeral: false });
    await k.answerInChunks(open.i, () => 'aa\nbb', { limit: 2 });
    assert.deepEqual(open.calls, [['editReply', { content: 'aa', ...quiet }], ['followUp', { content: 'bb', ...quiet }]]);
  });

  test('answerInChunks stays ephemeral after a public reply, and leaves a pressed message alone', async () => {
    // reply(); deferReply() + editReply(); deferUpdate() on a button
    for (const state of [{ replied: true, ephemeral: false }, { deferred: true, replied: true, ephemeral: false }, { deferred: true }]) {
      const { i, calls } = fakeCommand(state);
      assert.equal(await k.answerInChunks(i, () => 'aa\nbb', { limit: 2 }), 'done');
      assert.deepEqual(calls, [['followUp', { content: 'aa', ...hidden }], ['followUp', { content: 'bb', ...hidden }]]);
    }
    const open = fakeCommand({ replied: true, ephemeral: true });
    await k.answerInChunks(open.i, () => 'aa', { ephemeral: false });
    assert.deepEqual(open.calls, [['followUp', { content: 'aa', ...quiet }]]);
  });

  test('answerInChunks shows the error text, without overwriting a piece already sent', async () => {
    const errors: unknown[] = [];
    const a = fakeCommand();
    const boom = new Error('boom');
    assert.equal(await k.answerInChunks(a.i, () => { throw boom; }, { onError: e => { errors.push(e); throw new Error('logger'); } }), 'failed');
    assert.deepEqual(errors, [boom]);
    assert.deepEqual(a.calls.at(-1), ['editReply', { content: 'Something went wrong.', ...quiet }]);
    const b = fakeCommand({ refuse: (_, n) => n === 3 });
    assert.equal(await k.answerInChunks(b.i, () => 'aa\nbb', { limit: 2, errorText: () => 'cut short' }), 'failed');
    assert.deepEqual(b.calls.slice(1).map(([name, x]) => [name, (x as { content: string }).content]), [['editReply', 'aa'], ['followUp', 'bb'], ['followUp', 'cut short']]);
    const c = fakeCommand();
    assert.equal(await k.answerInChunks(c.i, () => { throw boom; }, { errorText: null }), 'failed');
    assert.equal(c.calls.length, 1);
  });

  test('answerInChunks does not run the work when it cannot answer', async () => {
    const { i, calls } = fakeCommand({ refuse: () => true });
    let ran = false;
    const errors: unknown[] = [];
    assert.equal(await k.answerInChunks(i, () => { ran = true; return 'x'; }, { onError: e => errors.push(e) }), 'failed');
    assert.equal(ran, false);
    assert.equal(errors.length, 1);
    assert.equal(calls.length, 1);
  });

  test('addCommands posts one by one and stops at a refusal', async () => {
    const posts: Array<[string, unknown]> = [];
    const rest = { async post(route: string, o: { body: unknown }) { posts.push([route, o.body]); if ((o.body as { name: string }).name === 'bad') throw apiError(50035); } };
    await k.addCommands(rest, { applicationId: 'A', guildId: 'G', commands: [{ toJSON: () => ({ name: 'x' }) }, { name: 'y' }] });
    await assert.rejects(k.addCommands(rest, { applicationId: 'A', commands: [{ name: 'bad' }, { name: 'z' }] }));
    assert.deepEqual(posts, [
      ['/applications/A/guilds/G/commands', { name: 'x' }],
      ['/applications/A/guilds/G/commands', { name: 'y' }],
      ['/applications/A/commands', { name: 'bad' }],
    ]);
  });

  test('registerCommands picks the guild or global route', async () => {
    const puts: Array<[string, unknown]> = [];
    const rest = { async put(route: string, o: { body: unknown }) { puts.push([route, o.body]); } };
    await k.registerCommands(rest, { applicationId: 'A', guildId: 'G', commands: [{ toJSON: () => ({ name: 'x' }) }] });
    await k.registerCommands(rest, { applicationId: 'A', commands: [{ name: 'y', ...k.EVERYWHERE }] });
    assert.deepEqual(puts, [
      ['/applications/A/guilds/G/commands', [{ name: 'x' }]],
      ['/applications/A/commands', [{ name: 'y', integration_types: [0, 1], contexts: [0, 1, 2] }]],
    ]);
  });
});

describe('attachments', () => {
  const att = (name: string, contentType: string, size: number) => ({ id: name, url: `https://cdn.discordapp.com/${name}`, name, contentType, size });

  test('pickAttachments sorts by type, size and count', () => {
    const msg = { attachments: new Map([['1', att('a.png', 'image/png', 10)], ['2', att('b.txt', 'text/plain', 10)], ['3', att('c.png', 'image/png', 999)], ['4', att('d.jpg', 'image/jpeg', 5)], ['5', att('e.webp', 'image/webp', 5)]]) };
    const r = k.pickAttachments(msg, { accept: k.IMAGES, maxBytes: 100, max: 2 });
    assert.deepEqual(r.accepted.map(a => a.name), ['a.png', 'd.jpg']);
    assert.deepEqual(r.rejected.map(x => [x.attachment.name, x.reason]), [['b.txt', 'type'], ['c.png', 'size'], ['e.webp', 'count']]);
    assert.equal(k.pickAttachments([att('a.png', 'image/png', 1)]).accepted.length, 1);
  });

  const fakeFetch = (status: number, body: Uint8Array, headers: Record<string, string> = {}) =>
    (async () => new Response(status === 200 ? (body as unknown as BodyInit) : null, { status, headers })) as unknown as typeof fetch;

  test('downloadAttachment checks host, size, type and status', async () => {
    const png = new Uint8Array(50);
    const ok = await k.downloadAttachment(att('a.png', 'image/png', 50), { maxBytes: 100, accept: k.IMAGES, fetch: fakeFetch(200, png, { 'content-type': 'image/png' }) });
    assert.ok(ok.ok && ok.data.length === 50 && ok.contentType === 'image/png');
    assert.deepEqual(await k.downloadAttachment('https://evil.example/a.png', { maxBytes: 100, fetch: fakeFetch(200, png) }), { ok: false, reason: 'host' });
    assert.deepEqual(await k.downloadAttachment('http://cdn.discordapp.com/a.png', { maxBytes: 100, fetch: fakeFetch(200, png) }), { ok: false, reason: 'host' });
    assert.deepEqual(await k.downloadAttachment(att('a.png', 'image/png', 500), { maxBytes: 100, fetch: fakeFetch(200, png) }), { ok: false, reason: 'too_large' });
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 10, fetch: fakeFetch(200, png) }), { ok: false, reason: 'too_large' });
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 100, accept: k.IMAGES, fetch: fakeFetch(200, png, { 'content-type': 'text/html' }) }), { ok: false, reason: 'unsupported', contentType: 'text/html' });
    const csv = await k.downloadAttachment({ url: 'https://cdn.discordapp.com/a.csv', contentType: 'text/csv; charset=Shift_JIS' }, { maxBytes: 100, accept: /^text\/csv$/, fetch: fakeFetch(200, png) });
    assert.ok(csv.ok && csv.contentType === 'text/csv' && csv.rawContentType === 'text/csv; charset=Shift_JIS');
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 100, fetch: fakeFetch(404, png) }), { ok: false, reason: 'http', status: 404 });
    const anyHost = await k.downloadAttachment('https://example.com/a', { maxBytes: 100, hosts: null, fetch: fakeFetch(200, png) });
    assert.ok(anyHost.ok);
  });

  test('downloadAttachment follows redirects only when asked, and only to allowed hosts', async () => {
    const hops: Record<string, () => Response> = {};
    const routed = (async (u: URL) => hops[u.toString()]!()) as unknown as typeof fetch;
    const redirect = (to: string) => () => new Response(null, { status: 302, headers: { location: to } });
    hops['https://cdn.discordapp.com/a'] = redirect('/b');
    hops['https://cdn.discordapp.com/b'] = () => new Response(new Uint8Array(3) as unknown as BodyInit, { status: 200 });
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 10, fetch: routed }), { ok: false, reason: 'http', status: 302 });
    const ok = await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 10, followRedirects: 2, fetch: routed });
    assert.ok(ok.ok && ok.data.length === 3);
    hops['https://cdn.discordapp.com/a'] = redirect('https://evil.example/x');
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 10, followRedirects: 2, fetch: routed }), { ok: false, reason: 'host' });
  });

  test('downloadAttachment reports network failures and timeouts', async () => {
    const failing = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 1, fetch: failing }), { ok: false, reason: 'network', error: 'fetch failed' });
    const hanging = ((_u: unknown, init: { signal: AbortSignal }) =>
      new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
    assert.deepEqual(await k.downloadAttachment('https://cdn.discordapp.com/a', { maxBytes: 1, timeoutMs: 10, fetch: hanging }), { ok: false, reason: 'timeout' });
  });
});

describe('history', () => {
  /** A channel holding messages with IDs 1..n. Discord returns newest first. */
  function fakeChannel(n: number) {
    const ids = Array.from({ length: n }, (_, i) => String(i + 1));
    const calls: unknown[] = [];
    const msg = (id: string) => ({ id, reference: null as null | { messageId?: string }, channel: undefined as unknown });
    const channel = {
      messages: {
        async fetch(o: { limit: number; before?: string; after?: string } | string) {
          calls.push(o);
          if (typeof o === 'string') return msg(o);
          let list = ids;
          if (o.before) list = list.filter(id => BigInt(id) < BigInt(o.before!));
          if (o.after) list = list.filter(id => BigInt(id) > BigInt(o.after!)).slice(0, o.limit);
          else list = list.slice(-o.limit);
          return new Map(list.reverse().map(id => [id, msg(id)]));
        },
      },
    };
    return { channel, calls, msg };
  }

  test('iterateMessages goes back newest first, page by page', async () => {
    const f = fakeChannel(25);
    const got: string[] = [];
    for await (const m of k.iterateMessages(f.channel as unknown as Parameters<typeof k.iterateMessages<{ id: string }>>[0], { pageSize: 10 })) got.push(m.id);
    assert.equal(got.length, 25);
    assert.equal(got[0], '25');
    assert.equal(got.at(-1), '1');
    assert.equal(f.calls.length, 3);
  });

  test('iterateMessages goes forward oldest first from `after`, and stops at limit', async () => {
    const f = fakeChannel(25);
    const got: string[] = [];
    for await (const m of k.iterateMessages(f.channel as unknown as Parameters<typeof k.iterateMessages<{ id: string }>>[0], { after: '5', pageSize: 10, limit: 12 })) got.push(m.id);
    assert.deepEqual(got, ['6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17']);
  });

  test('fetchConversation adds the replied message and its context, oldest first', async () => {
    const f = fakeChannel(40);
    const message = { ...f.msg('40'), reference: { messageId: '10' }, channel: f.channel };
    const r = await k.fetchConversation(message as unknown as Parameters<typeof k.fetchConversation>[0], { limit: 3, replyContext: 2 });
    assert.deepEqual(r.messages.map(m => m.id), ['8', '9', '10', '37', '38', '39', '40']);
    assert.equal(r.replyTo?.id, '10');
  });
});

describe('util', () => {
  test('rate limiter: window, gap, refund', () => {
    let t = 0;
    const rl = k.createRateLimiter({ max: 2, windowMs: 1000, minGapMs: 100, now: () => t });
    assert.deepEqual(rl.reserve('a'), { ok: true });
    t = 50;
    assert.deepEqual(rl.reserve('a'), { ok: false, retryAfterMs: 50, retryAt: 100 });
    t = 200;
    assert.deepEqual(rl.reserve('a'), { ok: true });
    t = 400;
    assert.deepEqual(rl.reserve('a'), { ok: false, retryAfterMs: 600, retryAt: 1000 });
    assert.deepEqual(rl.reserve('a', 1000), { ok: true });
    rl.refund('a');
    assert.deepEqual(rl.reserve('b'), { ok: true });
    rl.refund('a');
    assert.deepEqual(rl.reserve('a'), { ok: true });
    t = 1300;
    assert.deepEqual(rl.reserve('a'), { ok: true });
  });

  test('rate limiter forgets the oldest keys', () => {
    const rl = k.createRateLimiter({ max: 1, windowMs: 1000, maxKeys: 2, now: () => 0 });
    rl.reserve('a');
    rl.reserve('b');
    rl.reserve('c');
    assert.deepEqual(rl.reserve('a'), { ok: true });
  });

  test('keyed queue runs one at a time per key and survives failures', async () => {
    const q = k.createKeyedQueue();
    const order: string[] = [];
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    const a1 = q.run('a', async () => { await wait(20); order.push('a1'); });
    const a2 = q.run('a', async () => { order.push('a2'); throw new Error('x'); });
    const a3 = q.run('a', async () => { order.push('a3'); return 3; });
    const b1 = q.run('b', async () => { order.push('b1'); });
    await assert.rejects(a2);
    assert.equal(await a3, 3);
    await Promise.all([a1, b1]);
    assert.deepEqual(order, ['b1', 'a1', 'a2', 'a3']);
    await wait(0);
    assert.equal(q.size, 0);
  });
});

describe('lifecycle', () => {
  test('logs client errors and destroys the client on a signal', async () => {
    const handlers = new Map<string, (...a: unknown[]) => void>();
    let destroyed = false;
    const logs: string[] = [];
    const client = { on: (e: string, h: (...a: unknown[]) => void) => handlers.set(e, h), destroy: async () => { destroyed = true; } };
    let hooked = false;
    const remove = k.installLifecycle(client, { log: (m, _e, kind) => logs.push(`${kind}: ${m}`), signals: ['SIGUSR2'], exit: false, onShutdown: () => { hooked = true; } });
    handlers.get('error')!(new Error('x'));
    process.emit('SIGUSR2', 'SIGUSR2');
    await new Promise(r => setTimeout(r, 0));
    remove();
    assert.deepEqual(logs, ['client-error: discord client error']);
    assert.ok(hooked && destroyed);
  });
});

describe('review fixes', () => {
  test('describeDiscordError redacts thrown strings too', () => {
    assert.equal(k.describeDiscordError('https://discord.com/api/webhooks/1/SECRET').message, 'https://discord.com/api/webhooks/1/[token]');
  });

  test('fenced pieces stay within the limit even with a long language name', () => {
    const body = ['```averyverylonglang', ...Array.from({ length: 40 }, (_, i) => `line ${i} ${'x'.repeat(20)}`), '```'].join('\n');
    for (const p of k.splitForDiscord(body, { limit: 120, fences: true })) assert.ok(p.length <= 120, `${p.length}`);
  });

  test('word breaks never exceed the limit when the space falls right at it', () => {
    for (const p of k.splitForDiscord('aaaaaaaaaa bbbbbbbbbb', { limit: 10, wordBreak: true })) assert.ok(p.length <= 10, JSON.stringify(p));
  });

  test('clip never leaves half an emoji', () => {
    assert.equal(k.clip('😀😀', 2), '…');
    assert.equal(k.clip('😀😀', 3), '😀…');
  });

  test('text displays are clipped to 4000', () => {
    assert.equal((k.text('x'.repeat(5000)).content as string).length, 4000);
  });

  test('flags given as arrays or BitFields are kept', () => {
    assert.deepEqual(k.addFlag(['Ephemeral'], 4096), ['Ephemeral', 4096]);
    assert.equal(k.addFlag({ bitfield: 64 }, 4096), 64 | 4096);
    assert.equal(k.addFlag(undefined, 4096), 4096);
    assert.ok(k.hasFlag({ bitfield: 64 | 32768 }, 32768));
    const p = k.v2Payload([], { flags: k.SUPPRESS_NOTIFICATIONS }) as unknown as { flags: number };
    assert.equal(p.flags, k.SUPPRESS_NOTIFICATIONS | k.IS_COMPONENTS_V2);
  });

  test('an explicit undefined allowedMentions does not turn pings on', async () => {
    let body: Record<string, unknown> = {};
    const user = { send: async (b: Record<string, unknown>) => { body = b; return {} as Message; } };
    await k.sendDM(user, { content: 'x', allowedMentions: undefined });
    assert.deepEqual(body.allowedMentions, k.NO_MENTIONS);
  });

  test('handleComponent edits ephemeral messages through the interaction, and V2 messages with a container', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const row = { type: 1, components: [] };
    const mk = (flags: number) => ({
      message: { flags: { bitfield: flags }, components: [{ type: 17, components: [] }, row], async edit(b: Record<string, unknown>) { calls.push(['message', b]); } },
      async deferUpdate() {},
      async editReply(b: Record<string, unknown>) { calls.push(['interaction', b]); },
    });
    await k.handleComponent(mk(k.EPHEMERAL) as never, { run: async () => ({ text: 'ok' }), errorText: 'e' });
    assert.deepEqual(calls.map(c => c[0]), ['interaction', 'interaction']);
    calls.length = 0;
    await k.handleComponent(mk(k.IS_COMPONENTS_V2) as never, { run: async () => ({ text: 'ok', components: 'keep' }), errorText: 'e' });
    const last = calls.at(-1)![1] as { flags: number; components: Array<{ toJSON?(): unknown }>; content?: string };
    assert.equal(last.flags, k.IS_COMPONENTS_V2);
    assert.equal(last.content, undefined);
    assert.deepEqual(last.components[0]!.toJSON!(), { type: 17, components: [{ type: 10, content: 'ok' }] });
    assert.equal(last.components[1], row);
  });

  test('installLifecycle gives up on a stuck shutdown and redacts by default', async (t) => {
    let destroyed = false;
    const client = { on: () => undefined, destroy: async () => { destroyed = true; } };
    const logs: string[] = [];
    const remove = k.installLifecycle(client, {
      signals: ['SIGUSR2'], exit: false, shutdownTimeoutMs: 20,
      onShutdown: () => new Promise(() => undefined),
      log: (_m, _e, kind) => logs.push(kind),
    });
    process.emit('SIGUSR2', 'SIGUSR2');
    await new Promise(r => setTimeout(r, 60));
    remove();
    assert.deepEqual(logs, ['shutdown-hook-failed']);
    assert.ok(destroyed);
    const printed: unknown[] = [];
    t.mock.method(console, 'error', (...a: unknown[]) => { printed.push(...a); });
    const handlers = new Map<string, (e: unknown) => void>();
    const remove2 = k.installLifecycle({ on: (e: string, h: (e: unknown) => void) => handlers.set(e, h), destroy: () => undefined }, { signals: [], catchUnhandledRejections: false });
    handlers.get('error')!(Object.assign(new Error('x'), { url: 'https://discord.com/api/v10/webhooks/1/SECRET/messages' }));
    remove2();
    assert.ok(!JSON.stringify(printed).includes('SECRET'));
  });
});

describe('readSecretFile', async () => {
  const { mkdtempSync, writeFileSync, chmodSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readSecretFile, SecretFileError } = await import('../src/bot/util.js');
  const dir = mkdtempSync(join(tmpdir(), 'dak-secret-'));
  const file = (name: string, text: string, mode: number) => { const p = join(dir, name); writeFileSync(p, text); chmodSync(p, mode); return p; };

  test('reads and trims a 600 file', () => {
    assert.equal(readSecretFile(file('ok', '  s3cret\n', 0o600)), 's3cret');
  });
  test('refuses loose permissions, empty and missing files without the secret in the error', () => {
    const loose = file('loose', 'hunter2', 0o644);
    assert.throws(() => readSecretFile(loose), (e: InstanceType<typeof SecretFileError>) =>
      e.code === 'LOOSE_PERMISSIONS' && !e.message.includes('hunter2') && e.message.includes('644'));
    assert.equal(readSecretFile(loose, { allowLoosePermissions: true }), 'hunter2');
    assert.throws(() => readSecretFile(file('empty', ' \n', 0o600)), (e: InstanceType<typeof SecretFileError>) => e.code === 'EMPTY');
    assert.throws(() => readSecretFile(join(dir, 'nope')), (e: InstanceType<typeof SecretFileError>) => e.code === 'NOT_FOUND');
  });
});

describe('v0.4.0 additions', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, statSync, readdirSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const util = await import('../src/bot/util.js');
  const dir = mkdtempSync(join(tmpdir(), 'dak-v040-'));

  test('errorMessage is exported from /util and /bot', () => {
    assert.equal(util.errorMessage(new Error('boom')), 'boom');
    assert.equal(util.errorMessage(42), '42');
    assert.equal(k.errorMessage, util.errorMessage);
  });

  test('describeDownloadFailure', () => {
    assert.equal(k.describeDownloadFailure({ ok: false, reason: 'http', status: 404 }), 'HTTP 404');
    assert.equal(k.describeDownloadFailure({ ok: false, reason: 'unsupported', contentType: 'image/heic' }), 'unsupported type image/heic');
    assert.equal(k.describeDownloadFailure({ ok: false, reason: 'timeout' }), 'timed out');
    assert.equal(k.describeDownloadFailure({ reason: 'count' }), 'too many attachments');
  });

  test('mentions: keep only the reply ping', () => {
    assert.deepEqual(k.NO_MENTIONS_EXCEPT_REPLY, { parse: [], repliedUser: true });
    assert.equal(k.mentionOnly(['123456789012345678']).repliedUser, false);
    assert.equal(k.mentionOnly(['123456789012345678'], { repliedUser: true }).repliedUser, true);
  });

  test('replyQuietly returns the reply or null, mentions off by default', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const ok = { reply: async (o: Record<string, unknown>) => { sent.push(o); return 'msg' as unknown as Message; } };
    assert.equal(await k.replyQuietly(ok, 'hi'), 'msg');
    assert.deepEqual(sent[0], { content: 'hi', allowedMentions: k.NO_MENTIONS });
    await k.replyQuietly(ok, 'hi', { allowedMentions: k.NO_MENTIONS_EXCEPT_REPLY });
    assert.deepEqual(sent[1]!.allowedMentions, k.NO_MENTIONS_EXCEPT_REPLY);
    const errs: unknown[] = [];
    const bad = { reply: async () => { throw new Error('nope'); } };
    assert.equal(await k.replyQuietly(bad, 'hi', { onError: e => errs.push(e) }), null);
    assert.equal(errs.length, 1);
    assert.equal(await k.replyQuietly(bad, 'hi', { onError: () => { throw new Error('logger'); } }), null);
  });

  test('createBusyKeys refuses a busy key and releases after the task, also on throw', async () => {
    const busy = util.createBusyKeys();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const first = busy.run('a', async () => { await gate; return 1; });
    assert.equal(busy.has('a'), true);
    assert.deepEqual(await busy.run('a', async () => 2), { ran: false });
    assert.deepEqual(await busy.run('b', async () => 3), { ran: true, value: 3 });
    release();
    assert.deepEqual(await first, { ran: true, value: 1 });
    assert.equal(busy.size, 0);
    await assert.rejects(busy.run('a', async () => { throw new Error('x'); }), /x/);
    assert.equal(busy.has('a'), false);
  });

  test('createBusyKeys: maxHoldMs frees a stuck key; a stale release does not free the new holder', () => {
    let t = 0;
    const busy = util.createBusyKeys({ maxHoldMs: 100, now: () => t });
    const r1 = busy.tryAcquire('k')!;
    assert.equal(busy.tryAcquire('k'), null);
    t = 100;
    const r2 = busy.tryAcquire('k');
    assert.ok(r2);
    r1(); // stale: must not release r2's hold
    assert.equal(busy.has('k'), true);
    r2!();
    r2!();
    assert.equal(busy.has('k'), false);
  });

  test('writeFileAtomic writes with 600, creates the directory with 700 and leaves no temp file', async () => {
    const target = join(dir, 'sub', 'state.json');
    await util.writeFileAtomic(target, '{"a":1}');
    await util.writeFileAtomic(target, '{"a":2}');
    assert.equal(readFileSync(target, 'utf8'), '{"a":2}');
    if (process.platform !== 'win32') {
      assert.equal(statSync(target).mode & 0o777, 0o600);
      assert.equal(statSync(join(dir, 'sub')).mode & 0o777, 0o700);
    }
    assert.deepEqual(readdirSync(join(dir, 'sub')), ['state.json']);
  });

  test('writeFileAtomic removes the temp file when the rename fails', async () => {
    const target = join(dir, 'isdir');
    (await import('node:fs')).mkdirSync(join(target, 'child'), { recursive: true }); // rename over a non-empty dir fails
    await assert.rejects(util.writeFileAtomic(target, 'x'));
    assert.deepEqual(readdirSync(dir).filter(n => n.endsWith('.tmp')), []);
  });

  test('readJsonFile: missing, valid, corrupt (throw / empty / quarantine)', async () => {
    const empty = () => ({ items: [] as number[] });
    assert.deepEqual(await util.readJsonFile(join(dir, 'none.json'), { empty }), { items: [] });
    const good = join(dir, 'good.json');
    writeFileSync(good, '{"items":[1]}');
    assert.deepEqual(await util.readJsonFile(good, { empty }), { items: [1] });
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{"items":');
    await assert.rejects(util.readJsonFile(bad, { empty }), (e: InstanceType<typeof util.JsonFileError>) => e.code === 'CORRUPT');
    assert.deepEqual(await util.readJsonFile(bad, { empty, onCorrupt: 'empty' }), { items: [] });
    assert.ok(existsSync(bad));
    const seen: Array<{ movedTo?: string }> = [];
    assert.deepEqual(await util.readJsonFile(bad, { empty, onCorrupt: 'quarantine', onCorruptFile: i => seen.push(i) }), { items: [] });
    assert.equal(existsSync(bad), false);
    assert.ok(seen[0]!.movedTo && existsSync(seen[0]!.movedTo));
    writeFileSync(good, '[1,2]');
    await assert.rejects(util.readJsonFile(good, { empty, validate: v => typeof v === 'object' && v !== null && !Array.isArray(v) }));
  });
});

describe('v0.4.1: write order and sync variants', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, statSync, readdirSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const util = await import('../src/bot/util.js');
  const dir = mkdtempSync(join(tmpdir(), 'dak-v041-'));

  test('writeFileAtomic: writes to one path finish in call order (the last call wins)', async () => {
    const target = join(dir, 'order.json');
    // A big first write and a tiny second one: without ordering the second could finish first and be overwritten.
    const big = 'x'.repeat(5_000_000);
    const p1 = util.writeFileAtomic(target, big);
    const p2 = util.writeFileAtomic(target, 'small');
    await Promise.all([p1, p2]);
    assert.equal(readFileSync(target, 'utf8'), 'small');
    const done: number[] = [];
    await Promise.all([1, 2, 3, 4, 5].map(i => util.writeFileAtomic(target, String(i)).then(() => done.push(i))));
    assert.deepEqual(done, [1, 2, 3, 4, 5]);
    assert.equal(readFileSync(target, 'utf8'), '5');
  });

  test('writeFileAtomic: a failed write does not block the next one', async () => {
    const blocked = join(dir, 'blocked');
    (await import('node:fs')).mkdirSync(join(blocked, 'child'), { recursive: true });
    const bad = util.writeFileAtomic(blocked, 'x');
    const target = join(dir, 'after.json');
    await assert.rejects(bad);
    await util.writeFileAtomic(target, 'ok');
    assert.equal(readFileSync(target, 'utf8'), 'ok');
  });

  test('writeFileAtomicSync writes 600 in a new 700 directory and leaves no temp file', () => {
    const target = join(dir, 'sync', 'state.json');
    util.writeFileAtomicSync(target, '{"a":1}');
    util.writeFileAtomicSync(target, '{"a":2}');
    assert.equal(readFileSync(target, 'utf8'), '{"a":2}');
    if (process.platform !== 'win32') {
      assert.equal(statSync(target).mode & 0o777, 0o600);
      assert.equal(statSync(join(dir, 'sync')).mode & 0o777, 0o700);
    }
    assert.deepEqual(readdirSync(join(dir, 'sync')), ['state.json']);
  });

  test('readJsonFileSync: missing, valid, corrupt (throw / empty / quarantine)', () => {
    const empty = () => ({ n: 0 });
    assert.deepEqual(util.readJsonFileSync(join(dir, 'none.json'), { empty }), { n: 0 });
    const f = join(dir, 's.json');
    writeFileSync(f, '{"n":3}');
    assert.deepEqual(util.readJsonFileSync(f, { empty }), { n: 3 });
    writeFileSync(f, '{"n":');
    assert.throws(() => util.readJsonFileSync(f, { empty }), (e: InstanceType<typeof util.JsonFileError>) => e.code === 'CORRUPT');
    assert.deepEqual(util.readJsonFileSync(f, { empty, onCorrupt: 'empty' }), { n: 0 });
    assert.ok(existsSync(f));
    const seen: Array<{ movedTo?: string }> = [];
    assert.deepEqual(util.readJsonFileSync(f, { empty, onCorrupt: 'quarantine', onCorruptFile: i => seen.push(i) }), { n: 0 });
    assert.equal(existsSync(f), false);
    assert.ok(seen[0]!.movedTo && existsSync(seen[0]!.movedTo));
  });
});

describe('createQuota', () => {
  const day = (t: number) => String(Math.floor(t / 1000));
  const end = (t: number) => (Math.floor(t / 1000) + 1) * 1000;

  test('per-key and shared limits, with cost; a refusal takes nothing', () => {
    let t = 0;
    const q = k.createQuota({ max: 3, totalMax: 4, periodOf: day, periodEndsAt: end, now: () => t });
    assert.deepEqual(q.reserve('a', { cost: 2 }), { ok: true, period: '0', resetsAt: 1000, remaining: 1 });
    assert.deepEqual(q.reserve('a', { cost: 2 }), { ok: false, reason: 'key', period: '0', resetsAt: 1000, remaining: 1 });
    assert.deepEqual(q.reserve('b', { cost: 2 }), { ok: true, period: '0', resetsAt: 1000, remaining: 0 });
    assert.equal(q.remaining('a'), 0);
    assert.deepEqual(q.reserve('c'), { ok: false, reason: 'total', period: '0', resetsAt: 1000, remaining: 0 });
    t = 1500;
    assert.deepEqual(q.reserve('a', { cost: 3 }), { ok: true, period: '1', resetsAt: 2000, remaining: 0 });
    assert.equal(q.remaining('c'), 1);
  });

  test('without totalMax or periodEndsAt', () => {
    const q = k.createQuota({ max: 1, periodOf: () => 'p' });
    assert.deepEqual(q.reserve('a'), { ok: true, period: 'p', remaining: 0 });
    assert.deepEqual(q.reserve('b'), { ok: true, period: 'p', remaining: 0 });
  });

  test('refund gives back to the key and the total, never below zero, not across periods', () => {
    let t = 0;
    const q = k.createQuota({ max: 2, totalMax: 2, periodOf: day, now: () => t });
    const r = q.reserve('a', { cost: 2 });
    assert.ok(r.ok);
    q.refund('a', 5, { period: r.period });
    assert.deepEqual(q.snapshot(), { v: 1, period: '0', total: 0, keys: {} });
    q.refund('b', 3, { period: '0' }); // never reserved: frees nothing
    q.reserve('a', { cost: 2 });
    assert.equal(q.reserve('b').ok, false);
    t = 1000;
    q.reserve('a');
    q.refund('a', 1, { period: '0' }); // the old period's refund does nothing
    assert.deepEqual(q.snapshot(), { v: 1, period: '1', total: 1, keys: { a: 1 } });
  });

  test('snapshot and restore round-trip as JSON; an earlier period starts empty', () => {
    let t = 0;
    const q1 = k.createQuota({ max: 5, totalMax: 9, periodOf: day, now: () => t });
    q1.reserve('a', { cost: 2 });
    q1.reserve('b');
    const saved = JSON.parse(JSON.stringify(q1.snapshot()));
    const q2 = k.createQuota({ max: 5, totalMax: 9, periodOf: day, now: () => t });
    q2.restore(saved);
    assert.equal(q2.remaining('a'), 3);
    assert.deepEqual(q2.snapshot(), saved);
    t = 1000;
    const q3 = k.createQuota({ max: 5, periodOf: day, now: () => t });
    q3.restore(saved);
    assert.deepEqual(q3.snapshot(), { v: 1, period: '1', total: 0, keys: {} });
  });

  test('restore throws on a malformed state and changes nothing', () => {
    const q = k.createQuota({ max: 5, periodOf: () => 'p' });
    q.reserve('a');
    const bad = [null, [], 'x', { v: 2, period: 'p', total: 0, keys: {} }, { v: 1, period: 1, total: 0, keys: {} },
      { v: 1, period: 'p', total: -1, keys: {} }, { v: 1, period: 'p', total: 0, keys: [] },
      { v: 1, period: 'p', total: 1, keys: { a: 1.5 } }, { v: 1, period: 'p', total: 1, keys: { a: '1' } }];
    for (const s of bad) assert.throws(() => q.restore(s), TypeError);
    assert.deepEqual(q.snapshot(), { v: 1, period: 'p', total: 1, keys: { a: 1 } });
  });

  test('restore reads a total below the keys sum on the safe side, keeps maxKeys, and survives __proto__', () => {
    const q = k.createQuota({ max: 5, totalMax: 10, maxKeys: 2, periodOf: () => 'p' });
    q.restore(JSON.parse('{"v":1,"period":"p","total":1,"keys":{"a":2,"__proto__":3,"c":4}}'));
    const s = q.snapshot();
    assert.equal(s.total, 9);
    assert.deepEqual(Object.keys(s.keys), ['__proto__', 'c']);
    assert.equal(q.remaining('a'), 1); // forgotten key: own limit back, shared total kept
  });

  test('maxKeys forgets the least recently reserved but keeps the total', () => {
    const q = k.createQuota({ max: 1, totalMax: 3, maxKeys: 2, periodOf: () => 'p' });
    q.reserve('a');
    q.reserve('b');
    q.reserve('c');
    assert.deepEqual(q.reserve('a'), { ok: false, reason: 'total', period: 'p', remaining: 0 });
  });

  test('reset, and invalid arguments', () => {
    const q = k.createQuota({ max: 2, totalMax: 3, periodOf: () => 'p' });
    q.reserve('a', { cost: 2 });
    q.reset('a');
    assert.equal(q.remaining('a'), 1); // own count cleared, shared total stays
    q.reset();
    assert.equal(q.remaining('a'), 2);
    assert.throws(() => q.reserve('a', { cost: 0 }), RangeError);
    assert.throws(() => q.reserve('a', { cost: 1.5 }), RangeError);
    assert.throws(() => q.refund('a', -1, { period: 'p' }), RangeError);
    assert.throws(() => k.createQuota({ max: 1, maxKeys: 0, periodOf: () => 'p' }), RangeError);
    assert.throws(() => k.createQuota({ max: -1, periodOf: () => 'p' }), RangeError);
    assert.throws(() => k.createQuota({ max: 1, totalMax: 0.5, periodOf: () => 'p' }), RangeError);
  });

  test('restore after reservations merges (the larger count wins) and never lowers the counts', () => {
    const q = k.createQuota({ max: 5, totalMax: 20, periodOf: () => 'p' });
    q.reserve('a', { cost: 4 });
    q.reserve('b', { cost: 1 });
    q.restore({ v: 1, period: 'p', total: 3, keys: { a: 1, c: 2 } });
    assert.deepEqual(q.snapshot(), { v: 1, period: 'p', total: 5, keys: { a: 4, c: 2, b: 1 } });
    q.restore({ v: 1, period: 'p', total: 12, keys: { b: 3 } });
    assert.equal(q.snapshot().total, 12);
    assert.equal(q.remaining('b'), 2);
    q.restore({ v: 1, period: 'other', total: 0, keys: {} }); // another period: ignored
    assert.equal(q.snapshot().total, 12);
  });

  test('a key forgotten by maxKeys cannot free shared units by refund', () => {
    const q = k.createQuota({ max: 2, totalMax: 4, maxKeys: 1, periodOf: () => 'p' });
    q.reserve('a', { cost: 2 });
    q.reserve('b', { cost: 2 }); // forgets a
    q.refund('a', 2, { period: 'p' });
    assert.deepEqual(q.snapshot(), { v: 1, period: 'p', total: 4, keys: { b: 2 } });
  });

  test('zero limits and a cost above the limit are refused', () => {
    assert.deepEqual(k.createQuota({ max: 0, periodOf: () => 'p' }).reserve('a'), { ok: false, reason: 'key', period: 'p', remaining: 0 });
    assert.deepEqual(k.createQuota({ max: 3, totalMax: 0, periodOf: () => 'p' }).reserve('a'), { ok: false, reason: 'total', period: 'p', remaining: 0 });
    assert.deepEqual(k.createQuota({ max: 3, periodOf: () => 'p' }).reserve('a', { cost: 4 }), { ok: false, reason: 'key', period: 'p', remaining: 3 });
  });
});

describe('retryWhileRefused', () => {
  const refused = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3000'), { code: 'ECONNREFUSED' });

  test('isConnectionRefused looks through code, cause and AggregateError', () => {
    assert.equal(k.isConnectionRefused(refused()), true);
    // fetch: TypeError('fetch failed') with the socket error in cause; several addresses give an AggregateError
    assert.equal(k.isConnectionRefused(new TypeError('fetch failed', { cause: refused() })), true);
    assert.equal(k.isConnectionRefused(new TypeError('fetch failed', { cause: new AggregateError([new Error('x'), refused()]) })), true);
    assert.equal(k.isConnectionRefused(Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' })), true);
    assert.equal(k.isConnectionRefused(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), false);
    assert.equal(k.isConnectionRefused(new Error('ECONNREFUSED in the text only')), false);
    assert.equal(k.isConnectionRefused('ECONNREFUSED'), false);
    assert.equal(k.isConnectionRefused(null), false);
    const loop: { code?: string; cause?: unknown } = {};
    loop.cause = loop;
    assert.equal(k.isConnectionRefused(loop), false);
  });

  test('retries only refused connections, with growing waits', async () => {
    const waits: number[] = [];
    const seen: number[] = [];
    const result = await k.retryWhileRefused(async attempt => {
      seen.push(attempt);
      if (attempt < 4) throw refused();
      return 'ok';
    }, { sleep: async ms => { waits.push(ms); }, onRetry: () => { throw new Error('logger broke'); } });
    assert.equal(result, 'ok');
    assert.deepEqual(seen, [1, 2, 3, 4]);
    assert.deepEqual(waits, [2000, 4000, 8000]);
  });

  test('gives up after the last try with the last error, capped waits', async () => {
    const waits: number[] = [];
    const retries: number[] = [];
    let calls = 0;
    await assert.rejects(
      k.retryWhileRefused(async () => { calls++; throw refused(); }, {
        sleep: async ms => { waits.push(ms); },
        onRetry: ({ attempt }) => { retries.push(attempt); },
      }),
      (err: unknown) => (err as { code?: string }).code === 'ECONNREFUSED',
    );
    assert.equal(calls, 6);
    assert.deepEqual(waits, [2000, 4000, 8000, 10000, 10000]);
    assert.deepEqual(retries, [1, 2, 3, 4, 5]);
  });

  test('passes other errors on at once', async () => {
    let calls = 0;
    const timeout = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    await assert.rejects(
      k.retryWhileRefused(async () => { calls++; throw timeout; }, { sleep: async () => {} }),
      timeout,
    );
    assert.equal(calls, 1);
  });

  test('custom options and abort', async () => {
    let calls = 0;
    await assert.rejects(
      k.retryWhileRefused(async () => { calls++; throw new Error('busy'); }, {
        attempts: 2, delayMs: 1, isRetryable: e => (e as Error).message === 'busy',
      }),
      /busy/,
    );
    assert.equal(calls, 2);

    calls = 0;
    await assert.rejects(k.retryWhileRefused(async () => { calls++; throw refused(); }, { attempts: 1 }));
    assert.equal(calls, 1);
    calls = 0;
    await assert.rejects(k.retryWhileRefused(async () => { calls++; throw refused(); }, { attempts: Number.NaN, delayMs: 0 }));
    assert.equal(calls, 6); // NaN falls back to the default instead of retrying forever

    const ac = new AbortController();
    const reason = new Error('shutting down');
    const p = k.retryWhileRefused(async () => { throw refused(); }, { signal: ac.signal, delayMs: 60_000 });
    setTimeout(() => ac.abort(reason), 5);
    await assert.rejects(p, (err: unknown) => err === reason);

    await assert.rejects(k.retryWhileRefused(async () => 1, { signal: AbortSignal.abort(reason) }), (err: unknown) => err === reason);
  });
});

describe('fixes from the full review', () => {
  test('splitForDiscord counts code blocks that open and close on one line', () => {
    const one = '```npm test```\nDone.';
    assert.deepEqual(k.splitForDiscord(one, { fences: true }), [one]);
    const long = one + '\n' + 'plain line\n'.repeat(40) + 'see ```a``` and ```b```';
    for (const p of k.splitForDiscord(long, { limit: 200, fences: true })) assert.equal((p.match(/```/g) ?? []).length % 2, 0, p);
    assert.ok(!k.splitForDiscord(long, { limit: 200, fences: true }).slice(1).some(p => p.startsWith('```')));
    // opened in the middle of a line; what follows is code, not a language
    const mid = k.splitForDiscord('Run this: ```ts\n' + 'x\n'.repeat(100) + '```', { limit: 100, fences: true });
    assert.ok(mid.length > 1 && mid[0]!.endsWith('\n```') && mid[1]!.startsWith('```ts\n'));
    assert.ok(k.splitForDiscord('```let a = 1\n' + 'x\n'.repeat(100) + '```', { limit: 100, fences: true })[1]!.startsWith('```\n'));
  });

  test('splitForDiscord ends even when an emoji is longer than the limit', () => {
    assert.deepEqual(k.splitForDiscord('a😀b', 1), ['a', '😀', 'b']);
  });

  test('the success reaction is only for a result that was shown', async () => {
    const log: string[] = [];
    const reply = { edit: async () => { throw apiError(50035); } };
    const message = {
      reply: async () => reply,
      react: async (e: string) => { log.push(e); return {}; },
      reactions: { cache: new Map() },
      client: { user: { id: '1' } },
    };
    const p = await k.startProgress(message as unknown as Message, { text: '…', reaction: null, successReaction: '✅' });
    assert.equal(await p.done('x'.repeat(3000)), false);
    assert.deepEqual(log, []);
  });

  test('retryWithoutFiles does not send again when the first may have been posted', async () => {
    const lost = Object.assign(new Error('socket'), { code: 'UND_ERR_SOCKET' });
    const errors = [
      Object.assign(new Error('Aborted'), { name: 'AbortError' }),
      Object.assign(new Error('bad gateway'), { status: 502 }),
      new TypeError('fetch failed', { cause: lost }),
    ];
    for (const err of errors) {
      let n = 0;
      const channel = { send: async () => { n++; throw err; } };
      await assert.rejects(k.sendInChunks(channel, 'x', { files: ['f'], retryWithoutFiles: true }), e => e === err);
      assert.equal(n, 1, err.message);
    }
    for (const err of [apiError(40005, { status: 413 }), Object.assign(new Error('no such file'), { code: 'ENOENT' })]) {
      let n = 0;
      const channel = { send: async () => { if (n++ === 0) throw err; return {} as Message; } };
      assert.equal((await k.sendInChunks(channel, 'x', { files: ['f'], retryWithoutFiles: true })).length, 1);
    }
  });

  test('sendTo and dmOrReply do not throw when the logger does', async () => {
    const bad = () => { throw new Error('logger'); };
    assert.equal(await k.sendTo({ channels: { fetch: async () => null } } as never, '1', 'x', { onError: bad }), null);
    const message = { author: { send: async () => { throw apiError(50007); } }, reply: async () => { throw apiError(50013); } };
    assert.equal(await k.dmOrReply(message, 'dm', 'reply', { onDmError: bad, onReplyError: bad }), null);
  });

  test('handleComponent brings back buttons from inside a container and a section', async () => {
    const edits: Array<{ components: unknown[] }> = [];
    const row = { type: 1, components: [{ type: 2, custom_id: 'a' }] };
    const beside = { data: { type: 2 }, toJSON: () => ({ type: 2, custom_id: 'b' }) };
    const i = {
      message: {
        flags: { bitfield: k.IS_COMPONENTS_V2 },
        components: [{ type: 17, components: [{ type: 10, content: 'Q' }, { type: 9, components: [], accessory: beside }, { type: 9, components: [], accessory: { type: 11 } }, row] }],
        async edit(b: { components: unknown[] }) { edits.push(b); },
      },
      async deferUpdate() {},
    };
    assert.equal(await k.handleComponent(i as never, { run: async () => { throw new Error('x'); }, errorText: 'Failed' }), 'failed');
    assert.deepEqual(edits.at(-1)!.components.slice(1), [{ type: 1, components: [{ type: 2, custom_id: 'b' }] }, row]);
  });

  test('handleComponent runs the work even when nothing can be shown first', async () => {
    let ran = 0;
    let deferred = false;
    const i = {
      message: { flags: { bitfield: k.EPHEMERAL }, components: [] },
      async deferUpdate() { throw apiError(10062); },
      async editReply() { if (!deferred) throw new Error('InteractionNotReplied'); },
    };
    await k.handleComponent(i as never, { run: async () => { ran++; deferred = true; return { text: 'ok' }; }, errorText: 'e' });
    assert.equal(ran, 1);
  });

  test('createRateLimiter: retryAt is right when both the gap and the window refuse', () => {
    let t = 0;
    const rl = k.createRateLimiter({ max: 1, windowMs: 60_000, minGapMs: 1000, now: () => t });
    rl.reserve('a');
    t = 100;
    const r = rl.reserve('a');
    assert.ok(!r.ok);
    t = r.retryAt;
    assert.ok(rl.reserve('a').ok);
  });

  test('splitForDiscord leaves no empty code block at a cut, and an unpaired ``` inside a line is text', () => {
    const a = k.splitForDiscord('a'.repeat(1870) + '\n```js\nconst x = 1;\n```', { fences: true });
    assert.deepEqual(a, ['a'.repeat(1870), '```js\nconst x = 1;\n```']);
    const b = k.splitForDiscord('```js\n' + 'x'.repeat(1868) + '\n```\nafter', { fences: true });
    assert.deepEqual(b, ['```js\n' + 'x'.repeat(1868) + '\n```', 'after']);
    assert.ok(k.splitForDiscord('```js\r\n' + 'const a = 1;\r\n'.repeat(5) + '```', { limit: 40, fences: true }).every(p => p.startsWith('```js')));
    assert.deepEqual(k.splitForDiscord('"q"; ```ab b word aZ. ```"q"; ', { limit: 34, fences: true })[0], '"q"; ');
    const c = 'x'.repeat(27) + '```not a fence\nplain text after';
    assert.equal((k.splitForDiscord(c, { limit: 50, fences: true }).join('').match(/```/g) ?? []).length, 1);
    // random text: every piece within the limit, no piece with an unclosed block, all other characters kept
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const parts = ['```', '```ts\n', '\n', 'あ ', '😀', '`x`', 'long'.repeat(12), '\n```\n', ' '];
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 1 + rnd(30) }, () => parts[rnd(parts.length)]).join('') + '\nend';
      const paired = (text.match(/`{3,}/g) ?? []).length % 2 === 0;
      const pieces = k.splitForDiscord(text, { limit: 40 + rnd(40), fences: true });
      if (paired) for (const p of pieces) assert.equal((p.match(/`{3,}/g) ?? []).length % 2, 0, JSON.stringify({ text, pieces }));
      const letters = (s: string) => s.replace(/[`\s]|ts/g, '');
      assert.equal(letters(pieces.join('\n')), letters(text), JSON.stringify({ text, pieces }));
    }
  });

  test('a custom emoji reaction is found and removed', async () => {
    const removed: string[] = [];
    const id = '123456789012345678';
    const cache = new Map([[id, { me: true, users: { remove: async (u: string) => { removed.push(u); } } }]]);
    const message = { client: { user: { id: '1' } }, reactions: { cache } } as never;
    for (const form of [`<a:loading:${id}>`, `<:loading:${id}>`, `loading:${id}`, `a:loading:${id}`, id]) {
      assert.ok(k.hasOwnReaction(message, form), form);
      await k.removeOwnReaction(message, form);
    }
    assert.equal(removed.length, 5);
  });

  test('createSteps keeps drawing when onRenderError throws', async () => {
    let n = 0;
    const s = k.createSteps('T', ['a'], async () => { if (n++ === 0) throw new Error('x'); }, { minIntervalMs: 0, onRenderError: () => { throw new Error('logger'); } });
    s.start(0);
    await s.flush();
    s.done(0);
    await s.flush();
    assert.ok(n >= 2);
  });

  test('createRateLimiter: a gap longer than the window holds, and max 0 refuses with a number', () => {
    let t = 0;
    const rl = k.createRateLimiter({ max: 5, windowMs: 1000, minGapMs: 5000, now: () => t });
    assert.ok(rl.reserve('a').ok);
    t = 2000;
    assert.deepEqual(rl.reserve('a'), { ok: false, retryAfterMs: 3000, retryAt: 5000 });
    assert.deepEqual(k.createRateLimiter({ max: 0, windowMs: 1000, now: () => 0 }).reserve('a'), { ok: false, retryAfterMs: 1000, retryAt: 1000 });
  });

  test('state files: long names, and two readers quarantining at once', async (t) => {
    const { mkdtemp, rm, writeFile, readdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'kit-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const name of ['n'.repeat(240), 'あ'.repeat(80)]) {
      await k.writeFileAtomic(join(dir, name), '1');
      k.writeFileAtomicSync(join(dir, name), '2');
    }
    const bad = join(dir, 'state.json');
    await writeFile(bad, '{broken');
    const read = () => k.readJsonFile(bad, { empty: () => 'empty', onCorrupt: 'quarantine' });
    assert.deepEqual(await Promise.all([read(), read()]), ['empty', 'empty']);
    assert.equal((await readdir(dir)).filter(f => f.startsWith('state.json.corrupt-')).length, 1);
  });

  test('small limits: no messages for limit 0, min_values within the options, each mention once', async () => {
    let fetched = 0;
    const channel = { messages: { fetch: async () => { fetched++; return new Map([['1', { id: '1' }]]); } } };
    for await (const _ of k.iterateMessages(channel as never, { limit: 0 })) assert.fail('no message expected');
    assert.equal(fetched, 0);
    const s = k.select({ customId: 's', options: Array.from({ length: 30 }, (_, i) => ({ label: `${i}`, value: `${i}` })), minValues: 28, maxValues: 30 });
    assert.deepEqual([s.min_values, s.max_values], [25, 25]);
    const id = '123456789012345678';
    assert.deepEqual(k.mentionOnly([id, id]).users, [id]);
  });

  test('downloadAttachment lets go of a body it does not read', async () => {
    let signal: AbortSignal | undefined;
    const fetch = (async (_u: URL, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Response('x', { status: 404 });
    }) as unknown as typeof globalThis.fetch;
    const r = await k.downloadAttachment({ url: 'https://cdn.discordapp.com/a.png' }, { maxBytes: 10, accept: ['image/png'], fetch } as never);
    assert.deepEqual(r, { ok: false, reason: 'http', status: 404 });
    assert.ok(signal?.aborted);
  });
});
