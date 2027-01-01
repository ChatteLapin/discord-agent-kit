// Checks that CommonJS consumers can use the package: require() at run time, and TypeScript with
// node10 ("moduleResolution": "node", which ignores "exports") and node16 resolution.
// Needs a build (npm run build). Links the package into test/cjs/node_modules first.
'use strict';
const { mkdirSync, rmSync, symlinkSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const here = __dirname;
const root = resolve(here, '../..');
const scope = join(here, 'node_modules', '@chattelapin');
rmSync(join(here, 'node_modules'), { recursive: true, force: true });
mkdirSync(scope, { recursive: true });
symlinkSync(root, join(scope, 'discord-agent-kit'), 'dir');

const fromHere = (id) => require(require.resolve(id, { paths: [here] }));
const bot = fromHere('@chattelapin/discord-agent-kit/bot');
const rest = fromHere('@chattelapin/discord-agent-kit/rest');
const util = fromHere('@chattelapin/discord-agent-kit/util');
const reader = fromHere('@chattelapin/discord-agent-kit/reader');
assert.deepEqual(bot.splitForDiscord('a b', 1900), ['a b']);
assert.equal(typeof rest.createDiscordRest, 'function');
assert.equal(typeof util.createKeyedQueue, 'function');
assert.equal(typeof util.retryWhileRefused, 'function');
assert.equal(util.isConnectionRefused({ code: 'ECONNREFUSED' }), true);
assert.equal(typeof reader.main, 'function');
assert.match(fromHere('@chattelapin/discord-agent-kit/shot').renderMessages('**a**').html, /<strong>a<\/strong>/);
assert.match(require.resolve('@chattelapin/discord-agent-kit/bot', { paths: [here] }), /dist[\\/]cjs[\\/]bot[\\/]index\.js$/);
console.log('require: ok');

// TypeScript 7 no longer has node10, so projects that use it are on an older TypeScript: check those with 5.
for (const [typescript, m] of [['typescript-5', 'node10'], ['typescript-5', 'node16'], ['typescript', 'node16']]) {
  const tsc = join(root, 'node_modules', typescript, 'bin', 'tsc');
  execFileSync(process.execPath, [tsc, '-p', join(here, `tsconfig.${m}.json`)], { stdio: 'inherit' });
  console.log(`types (${typescript}, ${m}): ok`);
}
