import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import type { Message } from 'discord.js';
import {
  IS_COMPONENTS_V2, NO_MENTIONS, removeOwnReaction, replyInChunks, splitForDiscord, startProgress, textContainer,
} from '../src/bot/index.js';

const BOT_ID = '999999999999999999';

/** A fake discord.js Message that records what the helpers do. */
function fakeMessage(opts: { failEdits?: number; failReply?: boolean } = {}) {
  const log: string[] = [];
  const reactions = new Map<string, { users: { remove(id: string): Promise<void> } }>();
  let failEdits = opts.failEdits ?? 0;
  const edits: unknown[] = [];
  const replies: unknown[] = [];
  const reply = {
    async edit(body: unknown) {
      edits.push(body);
      if (failEdits > 0) {
        failEdits--;
        throw new Error('edit rejected');
      }
      log.push('edit');
      return reply;
    },
  };
  const message = {
    client: { user: { id: BOT_ID } },
    reactions: { cache: reactions },
    async react(emoji: string) {
      log.push(`react ${emoji}`);
      reactions.set(emoji, {
        users: {
          async remove(id: string) {
            assert.equal(id, BOT_ID);
            log.push(`unreact ${emoji}`);
            reactions.delete(emoji);
          },
        },
      });
    },
    async reply(body: unknown) {
      if (opts.failReply) throw new Error('reply rejected');
      replies.push(body);
      log.push('reply');
      return reply;
    },
  };
  return { message: message as unknown as Message, log, edits, replies, reactions };
}

test('splitForDiscord keeps short text whole', () => {
  assert.deepEqual(splitForDiscord('hello'), ['hello']);
  assert.deepEqual(splitForDiscord(''), ['']);
});

test('splitForDiscord splits at line breaks and cuts only overlong lines', () => {
  assert.deepEqual(splitForDiscord('aaa\nbbb\nccc', 7), ['aaa\nbbb', 'ccc']);
  assert.deepEqual(splitForDiscord('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(splitForDiscord('ab\ncdefghij\nk', 4), ['ab', 'cdef', 'ghij', 'k']);
  for (const piece of splitForDiscord('x'.repeat(5000) + '\n' + 'y\n'.repeat(3000))) {
    assert.ok(piece.length <= 1900);
  }
});

test('splitForDiscord does not cut an emoji in half', () => {
  const pieces = splitForDiscord('ab😀cd', 3);
  assert.deepEqual(pieces, ['ab', '😀c', 'd']);
});

test('progress: an update that starts after done() does not overwrite the result', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: '…' });
  const finishing = p.done('Result');
  assert.equal(await p.update('late progress'), false);
  await finishing;
  assert.deepEqual(f.edits.at(-1), { content: 'Result', allowedMentions: NO_MENTIONS });
});

test('splitForDiscord rejects a bad limit', () => {
  assert.throws(() => splitForDiscord('x', 0), RangeError);
});

test('replyInChunks sends one reply per piece with mentions off', async () => {
  const f = fakeMessage();
  const sent = await replyInChunks(f.message, 'aaa\nbbb\nccc', 7);
  assert.equal(sent.length, 2);
  assert.deepEqual(f.replies, [
    { content: 'aaa\nbbb', allowedMentions: NO_MENTIONS },
    { content: 'ccc', allowedMentions: NO_MENTIONS },
  ]);
});

test('progress: react, reply at once, update, then done removes the reaction', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: 'Reading…' });
  assert.deepEqual(f.replies, [{ content: 'Reading…', allowedMentions: NO_MENTIONS }]);
  assert.equal(await p.update('Retrying…'), true);
  assert.equal(await p.done('Result'), true);
  assert.equal(p.finished, true);
  assert.deepEqual(f.log, ['react ⏳', 'reply', 'edit', 'edit', 'unreact ⏳']);
  assert.deepEqual(f.edits.at(-1), { content: 'Result', allowedMentions: NO_MENTIONS });
});

test('progress: done with full options keeps mentions off unless the caller sets them', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: '…', reaction: null });
  await p.done({ content: 'Result', components: [] });
  assert.deepEqual(f.edits.at(-1), { allowedMentions: NO_MENTIONS, content: 'Result', components: [] });
  const g = fakeMessage();
  const q = await startProgress(g.message, { text: '…', reaction: null });
  await q.done({ content: 'Hi', allowedMentions: { parse: ['users'] } });
  assert.deepEqual(g.edits.at(-1), { content: 'Hi', allowedMentions: { parse: ['users'] } });
});

test('progress: fail removes the working reaction and adds the failure reaction', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: '…' });
  assert.equal(await p.fail('Could not read it.'), true);
  assert.deepEqual(f.log, ['react ⏳', 'reply', 'edit', 'unreact ⏳', 'react ❌']);
  assert.ok(!f.reactions.has('⏳'));
});

test('progress: calls after finishing do nothing', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: '…' });
  await p.done('ok');
  assert.equal(await p.update('late'), false);
  assert.equal(await p.fail('late'), false);
  assert.equal(await p.done('again'), false);
  assert.deepEqual(f.log, ['react ⏳', 'reply', 'edit', 'unreact ⏳']);
});

test('progress: a failed update is reported, not thrown', async () => {
  const f = fakeMessage({ failEdits: 1 });
  const p = await startProgress(f.message, { text: '…' });
  assert.equal(await p.update('x'), false);
  assert.equal(await p.done('ok'), true);
});

test('progress: done falls back to plain text when the full result is rejected', async () => {
  const f = fakeMessage({ failEdits: 1 });
  const p = await startProgress(f.message, { text: '…' });
  assert.equal(await p.done({ content: 'with file', files: [] }, { fallbackText: 'text only' }), true);
  assert.deepEqual(f.edits.at(-1), { content: 'text only', allowedMentions: NO_MENTIONS });
  assert.ok(!f.reactions.has('⏳'));
});

test('progress: done without a fallback still removes the reaction when the edit fails', async () => {
  const f = fakeMessage({ failEdits: 1 });
  const p = await startProgress(f.message, { text: '…' });
  assert.equal(await p.done('x'), false);
  assert.ok(!f.reactions.has('⏳'));
  assert.equal(p.finished, true);
});

test('progress: Components V2 mode wraps every text in a container', async () => {
  const f = fakeMessage();
  const p = await startProgress(f.message, { text: 'Reading…', componentsV2: true, reaction: '👀' });
  await p.update('Still reading…');
  const first = f.replies[0] as { flags: number; components: unknown[]; content?: string };
  assert.equal(first.flags, IS_COMPONENTS_V2);
  assert.equal(first.content, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(first.components)), [textContainer('Reading…').toJSON()]);
  const second = f.edits[0] as { flags: number };
  assert.equal(second.flags, IS_COMPONENTS_V2);
  assert.deepEqual(f.log.slice(0, 2), ['react 👀', 'reply']);
});

test('progress: a failing reply propagates so the caller can handle it', async () => {
  const f = fakeMessage({ failReply: true });
  await assert.rejects(startProgress(f.message, { text: '…' }), /reply rejected/);
});

test('removeOwnReaction ignores a missing reaction and errors', async () => {
  const f = fakeMessage();
  await removeOwnReaction(f.message, '⏳');
  f.reactions.set('⏳', { users: { async remove() { throw new Error('nope'); } } });
  await removeOwnReaction(f.message, '⏳');
});

test('bot helpers import discord.js for types only, and nothing else but Node built-ins', () => {
  const dir = new URL('../src/bot/', import.meta.url);
  for (const f of readdirSync(dir).filter(n => n.endsWith('.ts'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/^\s*(import|export)\b[^;]*?from\s+['"]([^'"]+)['"]/gms)) {
      const [whole, , spec] = m;
      if (spec === 'discord.js') assert.match(whole!, /^\s*import type /, `${f}: ${whole}`);
      else assert.match(spec!, /^(\.\/[a-z]+\.js|node:[a-z/]+)$/, `${f}: ${spec}`);
    }
  }
});

test('progress: when the first reply fails, the reaction is taken back off and the error is thrown', async () => {
  const f = fakeMessage({ failReply: true });
  await assert.rejects(startProgress(f.message, { text: '…' }), /reply rejected/);
  assert.deepEqual(f.log, ['react ⏳', 'unreact ⏳']);
  assert.equal(f.reactions.has('⏳'), false);
});

/** A progress reply that can itself be replied to (for overflow tests). */
function fakeThread(opts: { failContinuationAt?: number; failFirstEdit?: boolean } = {}) {
  const edits: Array<{ content?: string }> = [];
  const continuations: Array<{ content?: string }> = [];
  let firstEdit = true;
  const progressReply = {
    async edit(body: { content?: string }) {
      if (firstEdit && opts.failFirstEdit) { firstEdit = false; throw new Error('edit rejected'); }
      firstEdit = false;
      edits.push(body);
      return progressReply;
    },
    async reply(body: { content?: string }) {
      if (continuations.length === opts.failContinuationAt) throw new Error('continuation rejected');
      continuations.push(body);
      return progressReply;
    },
  };
  const message = {
    client: { user: { id: BOT_ID } },
    reactions: { cache: new Map() },
    async react() {},
    async reply() { return progressReply; },
  };
  return { message: message as unknown as Message, edits, continuations };
}

const LONG = Array.from({ length: 60 }, (_, i) => `line ${i} `.padEnd(80, '.')).join('\n'); // ~4900 chars

test('progress overflow: long result goes into the reply and the rest follows as replies', async () => {
  const f = fakeThread();
  const p = await startProgress(f.message, { text: '…', reaction: null });
  assert.equal(await p.done(LONG, { overflow: 'reply' }), true);
  const all = [f.edits[0]!.content, ...f.continuations.map(c => c.content)];
  assert.ok(f.continuations.length >= 2);
  for (const piece of all) assert.ok(piece!.length <= 2000);
  for (const c of f.continuations) assert.deepEqual((c as { allowedMentions?: unknown }).allowedMentions, NO_MENTIONS);
  assert.equal(all.join('\n'), LONG);
});

test('progress overflow: off by default; short text is a single edit', async () => {
  const f = fakeThread();
  const p = await startProgress(f.message, { text: '…', reaction: null });
  await p.done(LONG);
  assert.equal(f.edits[0]!.content, LONG); // passed as is (Discord would reject it)
  assert.equal(f.continuations.length, 0);
  const g = fakeThread();
  const q = await startProgress(g.message, { text: '…', reaction: null });
  await q.fail('short', { overflow: 'reply' });
  assert.equal(g.edits[0]!.content, 'short');
  assert.equal(g.continuations.length, 0);
});

test('progress overflow: a failed continuation stops, is reported and still returns true', async () => {
  const f = fakeThread({ failContinuationAt: 1 });
  const errors: unknown[] = [];
  const p = await startProgress(f.message, { text: '…', reaction: null });
  assert.equal(await p.fail(LONG, { overflow: 'reply', onOverflowError: e => errors.push(e) }), true);
  assert.equal(f.continuations.length, 1);
  assert.equal(errors.length, 1);
});

test('progress overflow: when the first piece cannot be edited in, nothing else is sent', async () => {
  const f = fakeThread({ failFirstEdit: true });
  const p = await startProgress(f.message, { text: '…', reaction: null });
  assert.equal(await p.done(LONG, { overflow: 'reply', fallbackText: 'too long' }), true);
  assert.equal(f.continuations.length, 0);
  assert.equal(f.edits[0]!.content, 'too long');
});
