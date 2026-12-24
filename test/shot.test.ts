import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { ShotError, findChromium, markdownToHtml, renderMessages, shootMessage } from '../src/shot/index.js';
import { main } from '../src/shot/main.js';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { actionRow, button, container, section, text, thumbnail, v2Payload } from '../src/bot/index.js';

const md = (s: string): string => markdownToHtml(s, { locale: 'en-US', timeZone: 'UTC', now: new Date('2026-01-02T00:00:00Z') });

test('shot markdown: inline styles, nesting and escapes', () => {
  assert.equal(md('**a *b*** __c__ ~~d~~ ||e|| `f*g*`'), '<p><strong>a <em>b</em></strong> <u>c</u> <s>d</s> <span class="spoiler">e</span> <code>f*g*</code></p>');
  assert.equal(md('\\*a\\* 2 * 3 * 4 snake_case_name'), '<p>*a* 2 * 3 * 4 snake_case_name</p>');
  assert.equal(md('**a\nb**'), '<p><strong>a\nb</strong></p>');
  assert.equal(md('<script>&"'), '<p>&lt;script&gt;&amp;&quot;</p>');
});

test('shot markdown: headings, small text, quotes, lists and code blocks', () => {
  assert.equal(md('# A\n-# b\n#c'), '<h1>A</h1><small>b</small><p>#c</p>');
  assert.equal(md('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(md('  - a\n- b'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(md('3. a\n4. b'), '<ol start="3"><li>a</li><li>b</li></ol>');
  assert.equal(md('> a\n> # b\nc'), '<blockquote><p>a</p><h1>b</h1></blockquote><p>c</p>');
  assert.equal(md('>>> a\nb'), '<blockquote><p>a\nb</p></blockquote>');
  assert.equal(md('x ```js\n# <a>\n``` y'), '<p>x </p><pre><code># &lt;a&gt;</code></pre><p> y</p>');
  assert.equal(md('```\na'), '<p>```\na</p>');
  assert.equal(md('a\n\n# b'), '<p>a\n\n</p><h1>b</h1>');
});

test('shot markdown: links, mentions, emoji and timestamps', () => {
  assert.equal(md('[a **b**](https://x.test/a_(b)) <https://x.test>'), '<p><a>a <strong>b</strong></a> <a>https://x.test</a></p>');
  assert.equal(md('(https://x.test/a).'), '<p>(<a>https://x.test/a</a>).</p>');
  assert.equal(md('[a](javascript:alert(1))'), '<p>[a](javascript:alert(1))</p>');
  assert.equal(markdownToHtml('<@1> <#2> @here', { names: { 1: 'Ann' } }),
    '<p><span class="mention">@Ann</span> <span class="mention">#2</span> <span class="mention">@here</span></p>');
  assert.match(md('x <:wave:123>'), /:wave:/);
  assert.match(md('🎉 <:wave:123>'), /^<div class="jumbo">/);
  assert.match(md('123'), /^<p>/);
  assert.match(md('<t:1767225600:D>'), /January 1, 2026/);
  assert.match(md('<t:1767225600:R>'), /yesterday/);
  assert.match(md('<t:9999999999999>'), /&lt;t:/); // out of range: left as written
});

test('shot markdown: hostile text ends quickly', () => {
  const start = Date.now();
  for (const unit of ['*', '_', '**', '__a', '||', '~~', '`', '```', '[', '[a](', '\\', '> ', '- ', '* a', '(https://x.test/(', '<t:1', '🎉 ', '_a ']) {
    md(unit.repeat(4000 / unit.length));
  }
  md('```\n' + 'a'.repeat(200_000));
  md('```\n' + 'a'.repeat(49_000));
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});

test('shot render: embeds, buttons and selects; nothing is loaded and signed URLs are not shown', () => {
  const { html, problems } = renderMessages({
    content: 'hi',
    embeds: [{
      title: '<b>', color: 0xff, fields: [{ name: 'n', value: 'v', inline: true }, { name: 'n2', value: 'v2', inline: true }, { name: 'n3', value: 'v3' }],
      image: { url: 'https://cdn.test/a.png?sig=SECRET' }, footer: { text: 'f' }, timestamp: '2026-01-02T03:04:00Z',
    }],
    components: [actionRow([button({ customId: 'x', label: 'Go', style: 'success' })])],
  }, { timeZone: 'UTC' });
  assert.deepEqual(problems, []);
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /--accent:#0000ff/);
  assert.equal(html.match(/class="fields"/g)!.length, 2);
  assert.match(html, /<button class="success"><span>Go<\/span>/);
  assert.match(html, />a\.png</);
  assert.doesNotMatch(html, /SECRET|https?:\/\//);
  assert.match(html, /default-src 'none'/);
});

test('shot render: values from the payload cannot add markup', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const { html } = renderMessages({
    content: evil,
    embeds: [{ title: evil, color: evil, author: { name: evil, icon_url: evil }, thumbnail: { url: `data:image/png;base64,${evil}` } }],
    components: [{ type: 1, components: [{ type: 2, style: evil, label: evil, emoji: { name: evil, id: evil } }, { type: 3, placeholder: evil }] }, { type: evil }],
  }, { name: evil, time: evil, locale: 'en-US', images: { [evil]: evil } });
  assert.doesNotMatch(html, /<img/);
});

test('shot render: Components V2 from the kit\'s builders, and builders with toJSON', () => {
  const payload = v2Payload([container([section('# T', thumbnail('attachment://a.png')), text('body')], { accentColor: 1 })] as never);
  const { html, problems, messages } = renderMessages(payload, { images: { 'a.png': 'data:image/png;base64,AAAA' } });
  assert.deepEqual(problems, []);
  assert.equal(messages[0]!.componentCharacters, 7);
  assert.match(html, /<img class="thumbnail" src="data:image\/png;base64,AAAA"/);
  assert.match(renderMessages({ embeds: [{ toJSON: () => ({ title: 'built' }) }] }).html, /built/);
});

test('shot render: says why Discord would refuse the message', () => {
  const problems = (m: object | string) => renderMessages(m).problems.join('\n');
  assert.match(problems('x'.repeat(2001)), /2001 characters \(at most 2000\)/);
  assert.match(problems({ components: [{ type: 10, content: 'x' }] }), /IsComponentsV2/);
  assert.match(problems({ flags: 1 << 15, content: 'x', components: [{ type: 10, content: 'y'.repeat(4001) }] }), /cannot have content[\s\S]*4001/);
  assert.match(problems({ flags: ['IsComponentsV2'], components: [{ type: 10, content: 'y' }], files: [{ name: 'a.png' }] }), /refers to the file a\.png/);
  assert.match(problems({ embeds: [{ description: 'x'.repeat(4097) }, { description: 'x'.repeat(2000) }] }), /4097[\s\S]*6097/);
  assert.match(problems({ components: [{ type: 99 }], flags: 1 << 15 }), /type 99 is not drawn/);
  assert.match(problems(''), /empty/);
  assert.equal(problems({ poll: {} }), 'polls and stickers are not drawn');
  assert.match(problems({ embeds: [{ title: 'x'.repeat(257), fields: Array.from({ length: 26 }, () => ({ name: 'n', value: 'v'.repeat(1025) })) }] }),
    /title is 257[\s\S]*26 fields[\s\S]*value is 1025/);
  const b = { type: 2, style: 1, label: 'x'.repeat(81), custom_id: 'a' };
  assert.match(problems({ components: [{ type: 1, components: [b, b, { type: 3, custom_id: 's', options: [] }] }] }),
    /own[\s\S]*label is 81[\s\S]*custom ID a[\s\S]*no options/);
  assert.match(problems({ flags: 1 << 15, components: [{ type: 9, components: [] }] }), /accessory/);
});

test('shot render: files are drawn once, above the embeds', () => {
  const { html } = renderMessages({ content: 'x', embeds: [{ title: 't', image: { url: 'attachment://a.png' } }], files: [{ name: 'a.png' }, { name: 'b.png' }, '/tmp/c.txt'] });
  assert.match(html, /class="content"[\s\S]*>b\.png<[\s\S]*c\.txt[\s\S]*<article class="embed"[\s\S]*>a\.png</);
  assert.equal(html.match(/a\.png/g)!.length, 1);
  const boxes = (h: string) => h.match(/placeholder">a\.png</g)?.length;
  const file = { name: 'a.png' };
  assert.equal(boxes(renderMessages([{ embeds: [{ image: { url: 'attachment://a.png' } }], files: [file] }, { content: 'x', files: [file] }]).html), 2);
  const png = { 'a.png': 'data:image/png;base64,AAAA' };
  assert.equal(renderMessages([{ files: [file] }, 'x'], { images: png }).html.match(/<img/g)!.length, 1);
  assert.equal(renderMessages(['x', 'y'], { images: png }).html.match(/<img/g)!.length, 1);
});

test('shot render: discord.js builders and file forms', () => {
  const { html, problems } = renderMessages({
    embeds: [new EmbedBuilder().setTitle('built').setAuthor({ name: 'who', iconURL: 'https://x.test/i.png' })],
    files: [new AttachmentBuilder('./one.png'), { attachment: '/tmp/two.png' }, Buffer.from('x'), new AttachmentBuilder(Buffer.from('x'), { name: 'four.txt' })],
  });
  assert.deepEqual(problems, []);
  for (const name of ['built', 'who', 'one.png', 'two.png', 'file.jpg', 'four.txt']) assert.ok(html.includes(name), name);
  for (const odd of [{}, { content: null, embeds: null, components: null }, { embeds: [null, 1, {}], components: [null, { type: 9 }, { type: 12 }, { type: 13 }], flags: null }]) renderMessages(odd);
});

test('shot render: split draws long text as several messages, with code blocks kept whole', () => {
  const long = '```js\n' + 'let a = 1;\n'.repeat(300) + '```';
  const { html, messages, problems } = renderMessages({ content: long, components: [actionRow([button({ customId: 'x', label: 'Go' })])] }, { split: true });
  assert.ok(messages.length === 2 && messages.every(m => m.characters <= 2000));
  assert.deepEqual(problems, []);
  assert.equal(html.match(/<pre>/g)!.length, 2);
  assert.equal(html.match(/<button/g)!.length, 1);
});

test('shot command: input, options and exit codes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shot-test-'));
  try {
    const out = join(dir, 'o.png');
    const run = async (argv: string[], stdin = '', fail?: Error) => {
      const io = { out: '', err: '', seen: undefined as unknown, opts: undefined as unknown };
      const code = await main(argv, {
        stdin: (async function* () { yield Buffer.from(stdin); })(),
        out: t => { io.out += t; },
        err: t => { io.err += t; },
        shoot: async (m, o) => {
          if (fail) throw fail;
          io.seen = m;
          io.opts = o;
          return { png: Buffer.from('png'), width: 720, height: 10, scale: 2, messages: [], problems: [] };
        },
      });
      return { code, ...io };
    };
    let r = await run(['-o', out], 'hello');
    assert.deepEqual([r.code, r.seen, JSON.parse(r.out).height, readFileSync(out, 'utf8')], [0, 'hello', 10, 'png']);
    writeFileSync(join(dir, 'm.json'), '[{"content":"a"}]');
    writeFileSync(join(dir, 'pic.png'), 'x');
    r = await run([join(dir, 'm.json'), '-o', out, '--file', join(dir, 'pic.png'), '--width', '390', '--light']);
    assert.deepEqual(r.seen, [{ content: 'a' }]);
    const { width, theme, images } = r.opts as { width: number; theme: string; images: object };
    assert.deepEqual({ width, theme, images }, { width: 390, theme: 'light', images: { 'pic.png': 'data:image/png;base64,eA==' } });
    for (const bad of [[], ['-o', out, '--width', '10'], ['-o', out, '--json'], ['-o', out, '--nope'], ['-o', out, '--tz', 'Nowhere'], ['-o', out, 'a', 'b'], ['-o', out, join(dir, 'missing')]]) {
      assert.equal((await run(bad, 'not json')).code, 2, bad.join(' '));
    }
    assert.equal((await run(['-o', out], 'x', new ShotError('NO_CHROMIUM', 'none'))).code, 3);
    assert.equal((await run(['-o', out], 'x', new ShotError('TIMEOUT', 'slow'))).code, 4);
    assert.equal((await run(['-o', out], 'x', new Error('other'))).code, 5);
    assert.equal((await run(['--help'])).code, 0);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('src/shot imports only node built-ins and kit files', () => {
  const dir = new URL('../src/shot/', import.meta.url);
  for (const f of readdirSync(dir)) {
    for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/^\s*(?:import|export)\b[^;]*?from\s+['"]([^'"]+)['"]/gms)) {
      assert.match(m[1]!, /^(\.\/[a-z]+\.js|\.\.\/bot\/(?:components|text|util)\.js|node:[a-z_/]+)$/, `${f}: ${m[1]}`);
    }
  }
});

const left = (): string[] => readdirSync(tmpdir()).filter(n => n.startsWith('discord-shot-'));

test('shot: a browser that hangs, fails or is missing leaves nothing behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shot-test-'));
  try {
    const script = (name: string, body: string): string => {
      const p = join(dir, name);
      writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return p;
    };
    const before = left();
    const listeners = process.listenerCount('exit');
    const code = async (chromium: string, o: object = {}) => {
      try {
        await shootMessage('x', { chromium, timeoutMs: 500, ...o });
      } catch (e) {
        return (e as ShotError).code;
      }
      return 'none';
    };
    assert.equal(await code(script('hang', 'exec sleep 30')), 'TIMEOUT');
    // A wrapper that stays in front of the browser: both must go.
    assert.equal(await code(script('wrap', `sleep 30 & echo $! > ${join(dir, 'pid')}; wait`)), 'TIMEOUT');
    const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
    await new Promise(r => setTimeout(r, 50));
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
    assert.equal(await code(script('fail', 'exit 3')), 'FAILED');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    assert.equal(await code(script('slow', 'sleep 30'), { signal: stop.signal, timeoutMs: 20_000 }), 'FAILED');
    // Answers every command, then stops before the page has loaded.
    const fake = join(dir, 'fake.mjs');
    writeFileSync(fake, `#!${process.execPath}
import { createReadStream, createWriteStream } from 'node:fs';
const out = createWriteStream('', { fd: 4 });
createReadStream('', { fd: 3 }).on('data', d => { for (const t of String(d).split('\\0').filter(Boolean)) {
  const m = JSON.parse(t);
  out.write(JSON.stringify({ id: m.id, result: {} }) + '\\0');
  if (m.method === 'Page.navigate') setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50);
} });
`, { mode: 0o755 });
    assert.equal(await code(fake, { timeoutMs: 20_000 }), 'FAILED');
    assert.equal(process.listenerCount('exit'), listeners);
    assert.equal(await code(join(dir, 'missing')), 'NO_CHROMIUM');
    assert.deepEqual(left(), before);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('shot command: a signal removes the browser and its files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shot-test-'));
  try {
    const slow = join(dir, 'slow');
    writeFileSync(slow, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/shot/cli.ts', '-o', join(dir, 'o.png'), 'README.md'],
      { env: { ...process.env, DISCORD_SHOT_CHROMIUM: slow, TMPDIR: dir }, stdio: 'ignore' });
    const mine = () => readdirSync(dir).filter(n => n.startsWith('discord-shot-'));
    for (let i = 0; i < 200 && mine().length === 0; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(mine().length, 1);
    child.kill('SIGTERM');
    assert.equal(await new Promise(r => child.once('exit', r)), 143);
    assert.deepEqual(mine(), []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('shot: a real picture', { skip: findChromium() ? false : 'no Chromium here' }, async t => {
  // Some machines (CI images, containers) do not let the browser start its sandbox.
  const shoot = async (o: Parameters<typeof shootMessage>[1]) => {
    try {
      return await shootMessage('# Hi\n' + 'line\n'.repeat(30), o);
    } catch (e) {
      t.diagnostic(String(e));
      return shootMessage('# Hi\n' + 'line\n'.repeat(30), { ...o, noSandbox: true });
    }
  };
  const { png, width, height, scale } = await shoot({ width: 390, scale: 2 });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width * scale, height * scale]);
  assert.ok(height > 600);
});
