import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import {
  createDiscordRest, DiscordHTTPError, createMessage, editMessage, settleMessage, sendMessageChunks, openDM, executeWebhook,
  parseWebhookUrl, verifyInteractionRequest, interactionPublicKey, messageResponse, deferResponse,
  editOriginalResponse, followUp, InteractionResponseType,
} from '../src/rest/index.js';
import { actionRow, discordErrorCode, describeDiscordError, linkButton } from '../src/bot/index.js';
import { build } from 'esbuild';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };
function fakeFetch(responses: Array<{ status: number; body?: unknown; headers?: Record<string, string> } | Error>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string | FormData }) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = responses.shift();
    if (!r) throw new Error('no more responses');
    if (r instanceof Error) throw r;
    return {
      status: r.status,
      headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null },
      text: async () => (r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    };
  };
  const sleeps: number[] = [];
  return { fetch, calls, sleeps, sleep: async (ms: number) => { sleeps.push(ms); } };
}

const TOKEN = 'secret-bot-token';

describe('createDiscordRest', () => {
  test('sends the bot token and JSON, returns parsed JSON', async () => {
    const f = fakeFetch([{ status: 200, body: { id: '1' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    assert.deepEqual(await rest.post('/x', { a: 1 }), { id: '1' });
    assert.equal(f.calls[0]!.url, 'https://discord.com/api/v10/x');
    assert.equal(f.calls[0]!.headers.Authorization, `Bot ${TOKEN}`);
    assert.equal(f.calls[0]!.headers['Content-Type'], 'application/json');
    assert.equal(f.calls[0]!.body, '{"a":1}');
  });

  test('waits out a short 429 (JSON retry_after) and retries', async () => {
    const f = fakeFetch([{ status: 429, body: { retry_after: 1.5 } }, { status: 204 }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    assert.equal(await rest.delete('/x'), null);
    assert.deepEqual(f.sleeps, [1500]);
  });

  test('a long 429 fails at once with retryAfterMs', async () => {
    const f = fakeFetch([{ status: 429, body: { retry_after: 60, message: 'You are being rate limited.' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await assert.rejects(rest.get('/x'), (e: DiscordHTTPError) => e.status === 429 && e.retryAfterMs === 60000);
    assert.deepEqual(f.sleeps, []);
  });

  test('retries 5xx and network errors, then gives up', async () => {
    const f = fakeFetch([{ status: 502 }, new TypeError('fetch failed'), { status: 200, body: { ok: true } }]);
    const rest = createDiscordRest({ fetch: f.fetch, sleep: f.sleep });
    assert.deepEqual(await rest.get('/x'), { ok: true });
    assert.equal(f.calls.length, 3);
    const g = fakeFetch([{ status: 500 }, { status: 500 }, { status: 500 }]);
    await assert.rejects(createDiscordRest({ fetch: g.fetch, sleep: g.sleep }).get('/x'), (e: DiscordHTTPError) => e.status === 500);
  });

  test('a connection that breaks while the body arrives is a network error: retried for GET, not for POST', async () => {
    let n = 0;
    const fetch = async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () => { if (n++ === 0) throw new TypeError('terminated'); return '{"ok":1}'; },
    });
    const rest = createDiscordRest({ token: TOKEN, fetch, sleep: async () => undefined });
    assert.deepEqual(await rest.get('/x'), { ok: 1 });
    n = 0;
    await assert.rejects(rest.post('/x', {}), (e: unknown) => e instanceof DiscordHTTPError && e.status === 0);
    assert.equal(n, 1);
  });

  test('errors carry the Discord code, hide tokens, and are not retried for 4xx', async () => {
    const f = fakeFetch([{ status: 403, body: { code: 50013, message: 'Missing Permissions' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    const err = await rest.post('/webhooks/123456789012345678/hook-secret', {}).catch(e => e);
    assert.ok(err instanceof DiscordHTTPError);
    assert.equal(discordErrorCode(err), 50013);
    assert.equal(f.calls.length, 1);
    const text = JSON.stringify(describeDiscordError(err)) + err.message + err.url;
    assert.equal(text.includes('hook-secret'), false);
    assert.equal(text.includes(TOKEN), false);
  });

  test('uploads files as multipart with payload_json', async () => {
    const f = fakeFetch([{ status: 200, body: { id: '1', channel_id: '2' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await createMessage(rest, '2', 'hi', { files: [{ name: 'a.txt', data: new TextEncoder().encode('x'), description: 'd' }] });
    const form = f.calls[0]!.body as FormData;
    assert.ok(form instanceof FormData);
    assert.equal(f.calls[0]!.headers['Content-Type'], undefined);
    const payload = JSON.parse(form.get('payload_json') as string);
    assert.deepEqual(payload.attachments, [{ id: 0, filename: 'a.txt', description: 'd' }]);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.ok(form.get('files[0]') instanceof Blob);
  });

  test('query and audit-log reason', async () => {
    const f = fakeFetch([{ status: 200, body: [] }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await rest.get('/channels/1/messages', { query: { limit: 5, before: undefined }, reason: 'clean up ✓' });
    assert.equal(f.calls[0]!.url, 'https://discord.com/api/v10/channels/1/messages?limit=5');
    assert.equal(f.calls[0]!.headers['X-Audit-Log-Reason'], encodeURIComponent('clean up ✓'));
  });
});

describe('retry safety', () => {
  test('a POST is not retried after a network error or 5xx (it may have posted)', async () => {
    const f = fakeFetch([new TypeError('fetch failed')]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await assert.rejects(rest.post('/channels/1/messages', { content: 'x' }), (e: DiscordHTTPError) => e.status === 0);
    assert.equal(f.calls.length, 1);
    const g = fakeFetch([{ status: 502 }]);
    await assert.rejects(createDiscordRest({ fetch: g.fetch, sleep: g.sleep }).post('/x', {}), (e: DiscordHTTPError) => e.status === 502);
    assert.equal(g.calls.length, 1);
  });

  test('a POST is retried after a 429, and after failures when retryUnsafe is set', async () => {
    const f = fakeFetch([{ status: 429, body: { retry_after: 0.1 } }, { status: 200, body: {} }]);
    await createDiscordRest({ fetch: f.fetch, sleep: f.sleep }).post('/x', {});
    assert.equal(f.calls.length, 2);
    const g = fakeFetch([{ status: 503 }, { status: 200, body: {} }]);
    await createDiscordRest({ fetch: g.fetch, sleep: g.sleep }).post('/x', {}, { retryUnsafe: true });
    assert.equal(g.calls.length, 2);
  });

  test('the bot token is never sent outside the API base', async () => {
    const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await rest.get('https://example.com/steal');
    await rest.get('https://discord.com/api/v10.evil.example/x');
    assert.equal(f.calls[0]!.headers.Authorization, undefined);
    assert.equal(f.calls[1]!.headers.Authorization, undefined);
  });
});

describe('messages', () => {
  test('mentions are off unless the payload sets them', async () => {
    const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await createMessage(rest, '1', '@everyone hi');
    await editMessage(rest, '1', '2', { content: 'x', allowed_mentions: { users: ['3'] } });
    assert.deepEqual(JSON.parse(f.calls[0]!.body as string).allowed_mentions, { parse: [] });
    assert.deepEqual(JSON.parse(f.calls[1]!.body as string).allowed_mentions, { users: ['3'] });
    assert.equal(f.calls[1]!.method, 'PATCH');
  });

  test('settleMessage removes components, pings nobody, and gives false for a deleted message', async () => {
    const f = fakeFetch([{ status: 200, body: {} }, { status: 404, body: { code: 10008, message: 'Unknown Message' } },
      { status: 400, body: { code: 50035, message: 'Invalid Form Body' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    assert.equal(await settleMessage(rest, '1', '2', 'Answered elsewhere'), true);
    assert.equal(f.calls[0]!.method, 'PATCH');
    assert.deepEqual(JSON.parse(f.calls[0]!.body as string), { content: 'Answered elsewhere', components: [], allowed_mentions: { parse: [] } });
    assert.equal(await settleMessage(rest, '1', '2', 'late'), false);
    await assert.rejects(settleMessage(rest, '1', '2', 'bad'), DiscordHTTPError);
  });

  test('settleMessage options: Components V2, kept components, embeds, clipping, and the other gone codes', async () => {
    const gone = [10003, 50001, 50013, 50083, 160005].map(code => ({ status: 403, body: { code, message: 'x' } }));
    const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }, ...gone]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    const row = { type: 1, components: [{ type: 2, style: 2, custom_id: 'undo', label: 'Undo' }] };
    await settleMessage(rest, '1', '2', 'Done', { componentsV2: true, components: [row] });
    const v2 = JSON.parse(f.calls[0]!.body as string);
    assert.equal(v2.flags, 1 << 15);
    assert.equal(v2.content, undefined);
    assert.equal(v2.components[0].type, 17);
    assert.equal(v2.components[0].components[0].content, 'Done');
    assert.deepEqual(v2.components[1], row);
    await settleMessage(rest, '1', '2', 'y'.repeat(2500), { embeds: [] });
    const plain = JSON.parse(f.calls[1]!.body as string);
    assert.equal(plain.content.length, 2000);
    assert.deepEqual(plain.embeds, []);
    for (let i = 0; i < gone.length; i++) assert.equal(await settleMessage(rest, '1', '2', 'late'), false);
  });

  test('sendMessageChunks splits, replies with the first piece only', async () => {
    const f = fakeFetch([{ status: 200, body: { id: 'a' } }, { status: 200, body: { id: 'b' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    const sent = await sendMessageChunks(rest, '1', 'x'.repeat(30), { limit: 20, replyTo: '9' });
    assert.deepEqual(sent.map(m => m.id), ['a', 'b']);
    const [p1, p2] = f.calls.map(c => JSON.parse(c.body as string));
    assert.equal(p1.message_reference.message_id, '9');
    assert.equal(p2.message_reference, undefined);
  });

  test('editMessage with files replaces the attachments (multipart PATCH)', async () => {
    const f = fakeFetch([{ status: 200, body: { id: '2' } }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await editMessage(rest, '1', '2', { content: 'new', allowed_mentions: { parse: [] } },
      { files: [{ name: 'b.png', data: new Uint8Array([1]), contentType: 'image/png' }] });
    assert.equal(f.calls[0]!.method, 'PATCH');
    const form = f.calls[0]!.body as FormData;
    assert.ok(form instanceof FormData);
    assert.deepEqual(JSON.parse(form.get('payload_json') as string).attachments, [{ id: 0, filename: 'b.png' }]);
    assert.equal((form.get('files[0]') as Blob).type, 'image/png');
  });

  test('openDM', async () => {
    const f = fakeFetch([{ status: 200, body: { id: '55' } }]);
    assert.equal(await openDM(createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep }), '7'), '55');
    assert.equal(f.calls[0]!.url.endsWith('/users/@me/channels'), true);
  });
});

describe('webhooks', () => {
  test('parseWebhookUrl accepts Discord webhook URLs only', () => {
    assert.deepEqual(parseWebhookUrl('https://discord.com/api/webhooks/123456789012345678/abc-DEF_1'), { id: '123456789012345678', token: 'abc-DEF_1' });
    assert.ok(parseWebhookUrl('https://canary.discordapp.com/api/v10/webhooks/123456789012345678/t'));
    assert.equal(parseWebhookUrl('http://discord.com/api/webhooks/123456789012345678/t'), null);
    assert.equal(parseWebhookUrl('https://discord.com.evil.example/api/webhooks/123456789012345678/t'), null);
    assert.equal(parseWebhookUrl('not a url'), null);
  });

  test('executeWebhook asks for components to be shown when there are any', async () => {
    const f = fakeFetch([{ status: 204 }, { status: 204 }, { status: 204 }]);
    const rest = createDiscordRest({ fetch: f.fetch, sleep: f.sleep });
    const target = { id: '123456789012345678', token: 't' };
    await executeWebhook(rest, target, { content: 'x', components: [actionRow([linkButton({ label: 'Open', url: 'https://example.com/' })])] });
    await executeWebhook(rest, target, { content: 'x', components: [] });
    await executeWebhook(rest, target, 'x');
    assert.deepEqual(f.calls.map((c) => new URL(c.url).search), ['?with_components=true', '', '']);
  });

  test('executeWebhook sends no bot token, keeps mentions off, passes wait and thread_id', async () => {
    const f = fakeFetch([{ status: 200, body: { id: 'm' } }, { status: 204 }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    const msg = await executeWebhook(rest, 'https://discord.com/api/webhooks/123456789012345678/tok', 'hi',
      { wait: true, threadId: '42', username: 'n' });
    assert.equal(msg?.id, 'm');
    assert.equal(f.calls[0]!.headers.Authorization, undefined);
    assert.equal(f.calls[0]!.url, 'https://discord.com/api/v10/webhooks/123456789012345678/tok?wait=true&thread_id=42');
    const body = JSON.parse(f.calls[0]!.body as string);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.username, 'n');
    assert.equal(await executeWebhook(rest, { id: '123456789012345678', token: 't' }, 'x'), null);
    await assert.rejects(executeWebhook(rest, { id: '123456789012345678', token: '../x' }, 'x'), TypeError);
    await assert.rejects(executeWebhook(rest, 'https://example.com/x', 'x'), TypeError);
  });
});

describe('HTTP interactions', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const hex = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(12).toString('hex');
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const body = '{"type":1}';
  const sig = sign(null, Buffer.from(ts + body), privateKey).toString('hex');

  test('maxAgeSeconds NaN keeps the default check', () => {
    const late = { maxAgeSeconds: Number.NaN, now: () => now + 3_600_000 };
    assert.equal(verifyInteractionRequest(hex, sig, ts, body, late), false);
    assert.equal(verifyInteractionRequest(hex, sig, ts, body, { ...late, maxAgeSeconds: 0 }), true);
  });

  test('accepts a valid signature (hex key or key object)', () => {
    assert.equal(verifyInteractionRequest(hex, sig, ts, body, { now: () => now }), true);
    assert.equal(verifyInteractionRequest(interactionPublicKey(hex), sig, ts, new TextEncoder().encode(body), { now: () => now }), true);
  });

  test('rejects tampering, old timestamps and junk without throwing', () => {
    assert.equal(verifyInteractionRequest(hex, sig, ts, '{"type":2}', { now: () => now }), false);
    assert.equal(verifyInteractionRequest(hex, sig, ts, body, { now: () => now + 600_000 }), false);
    assert.equal(verifyInteractionRequest(hex, sig, ts, body, { now: () => now + 600_000, maxAgeSeconds: 0 }), true);
    assert.equal(verifyInteractionRequest(hex, null, ts, body), false);
    assert.equal(verifyInteractionRequest(hex, 'zz', ts, body), false);
    assert.equal(verifyInteractionRequest('not-hex', sig, ts, body, { now: () => now }), false);
    assert.throws(() => interactionPublicKey('abc'), TypeError);
  });

  test('response bodies', () => {
    assert.deepEqual(messageResponse('hi', { ephemeral: true }),
      { type: InteractionResponseType.ChannelMessageWithSource, data: { content: 'hi', allowed_mentions: { parse: [] }, flags: 64 } });
    assert.equal(messageResponse('x', { update: true }).type, InteractionResponseType.UpdateMessage);
    assert.deepEqual(deferResponse({ ephemeral: true }), { type: 5, data: { flags: 64 } });
    assert.deepEqual(deferResponse({ update: true }), { type: 6 });
  });

  test('follow-ups use the interaction token, not the bot token', async () => {
    const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }]);
    const rest = createDiscordRest({ token: TOKEN, fetch: f.fetch, sleep: f.sleep });
    await editOriginalResponse(rest, '123456789012345678', 'itok', 'done');
    await followUp(rest, '123456789012345678', 'itok', 'more', { ephemeral: true });
    assert.equal(f.calls[0]!.url.endsWith('/webhooks/123456789012345678/itok/messages/@original'), true);
    assert.equal(f.calls[0]!.headers.Authorization, undefined);
    assert.equal(JSON.parse(f.calls[1]!.body as string).flags, 64);
  });
});

test('src/rest imports only node built-ins and kit files (no discord.js, no dependencies)', () => {
  const dir = new URL('../src/rest/', import.meta.url);
  for (const f of readdirSync(dir).filter(n => n.endsWith('.ts'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/^import .* from '([^']+)'/gm)) {
      assert.match(m[1]!, /^(node:|\.\/|\.\.\/bot\/)/, `${f} imports ${m[1]}`);
    }
  }
});

test('a bundle holds only what is used: sending needs nothing from Node', async () => {
  const bundle = async (code: string) => (await build({
    stdin: { contents: code, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['node:*'],
  })).outputFiles[0]!.text;
  assert.doesNotMatch(await bundle("export { createDiscordRest, executeWebhook } from './dist/rest/index.js'"), /node:/);
  assert.match(await bundle("export { verifyInteractionRequest } from './dist/rest/index.js'"), /node:crypto/);
  // The commands run when they are loaded, so they must stay.
  assert.match(await bundle("import './dist/reader/cli.js'"), /process\.exitCode/);
});
