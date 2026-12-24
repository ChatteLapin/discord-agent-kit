"use strict";
// The discord-shot command.
Object.defineProperty(exports, "__esModule", { value: true });
exports.main = main;
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const util_js_1 = require("../bot/util.js");
const index_js_1 = require("./index.js");
const HELP = `usage: discord-shot [options] [FILE]

Draw a Discord message as a PNG before sending it. Needs Chromium or Chrome. No token; nothing is sent.

  FILE             the message; "-" or nothing reads standard input. Markdown text, or with --json
                   (or a name ending in .json) the payload: content, embeds, components, flags;
                   an array draws several messages
  -o, --out PNG    where to write the picture (required)
  --json           read the input as JSON
  --file PATH      a file sent along (repeat for more); images are drawn, also for attachment://name
  --split          draw text over 2000 characters as several messages, split at line breaks
  --width N        320-2000 (default 720; a phone is about 390)
  --scale N        1-3 pixels per pixel (default 2)
  --light          light theme
  --name TEXT      the sender's name (default "Bot")
  --time TEXT      the time next to the name, as it is (default "Today at 12:00")
  --locale TAG     language of <t:...> timestamps and of the fonts (default en-US)
  --tz ZONE        time zone of <t:...> timestamps (default: this machine's)
  --timeout SEC    give up after this long (default 30)
  --no-sandbox     start the browser without its sandbox (some containers need it)
  -h, --help       show this help

Prints JSON: file, width, height, scale, messages (characters of each) and problems (why Discord would
refuse the message, and what is not drawn). Problems do not change the exit code.
The browser is $DISCORD_SHOT_CHROMIUM, or one found on this machine.
exit codes: 0 ok, 2 usage error, 3 no browser, 4 timeout, 5 other failure
`;
const MAX_INPUT = 1_000_000;
const MAX_FILE = 10 * 1024 * 1024;
const IMAGE_TYPES = {
    '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.avif': 'avif',
};
class UsageError extends Error {
}
async function readAll(stream) {
    const parts = [];
    let size = 0;
    for await (const part of stream) {
        parts.push(Buffer.from(part));
        size += part.length;
        if (size > MAX_INPUT)
            throw new UsageError(`the message is over ${MAX_INPUT} bytes`);
    }
    return Buffer.concat(parts).toString('utf8');
}
function number(name, value, min, max) {
    if (value === undefined)
        return undefined;
    const n = Number(value);
    if (value.trim() === '' || !(n >= min && n <= max))
        throw new UsageError(`--${name} must be between ${min} and ${max}`);
    return n;
}
function parseMessage(text, json) {
    if (!json)
        return text;
    let value;
    try {
        value = JSON.parse(text);
    }
    catch (e) {
        throw new UsageError(`the message is not JSON: ${(0, util_js_1.errorMessage)(e)}`);
    }
    const ok = (v) => typeof v === 'string' || (typeof v === 'object' && v !== null && !Array.isArray(v));
    if (Array.isArray(value) ? value.length === 0 || !value.every(ok) : !ok(value)) {
        throw new UsageError('the JSON must be a message payload, or an array of them');
    }
    return value;
}
/** A file given with --file. Only images carry data; others are drawn by name. */
async function attach(path) {
    const type = IMAGE_TYPES[(0, node_path_1.extname)(path).toLowerCase()];
    try {
        const { size } = await (0, promises_1.stat)(path);
        if (!type)
            return [(0, node_path_1.basename)(path), ''];
        if (size > MAX_FILE)
            throw new UsageError(`${path} is over ${MAX_FILE} bytes`);
        return [(0, node_path_1.basename)(path), `data:image/${type};base64,${(await (0, promises_1.readFile)(path)).toString('base64')}`];
    }
    catch (e) {
        throw e instanceof UsageError ? e : new UsageError(`cannot read ${path}: ${(0, util_js_1.errorMessage)(e)}`);
    }
}
async function run(argv, o, out) {
    let args;
    try {
        args = (0, node_util_1.parseArgs)({
            args: argv,
            allowPositionals: true,
            options: {
                out: { type: 'string', short: 'o' }, json: { type: 'boolean' }, file: { type: 'string', multiple: true },
                split: { type: 'boolean' }, width: { type: 'string' }, scale: { type: 'string' }, light: { type: 'boolean' },
                name: { type: 'string' }, time: { type: 'string' }, locale: { type: 'string' }, tz: { type: 'string' },
                timeout: { type: 'string' }, 'no-sandbox': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
            },
        });
    }
    catch (e) {
        throw new UsageError((0, util_js_1.errorMessage)(e));
    }
    const { values: v, positionals } = args;
    if (v.help)
        return out(HELP);
    if (positionals.length > 1)
        throw new UsageError('give one FILE');
    if (!v.out)
        throw new UsageError('say where to write the picture: -o PNG');
    const opts = {
        width: number('width', v.width, 320, 2000),
        scale: number('scale', v.scale, 1, 3),
        timeoutMs: (number('timeout', v.timeout, 1, 600) ?? 30) * 1000,
        theme: v.light ? 'light' : 'dark',
        split: v.split,
        name: v.name,
        time: v.time,
        locale: v.locale,
        timeZone: v.tz,
        noSandbox: v['no-sandbox'],
        signal: o.signal,
    };
    try {
        new Intl.DateTimeFormat(v.locale, { timeZone: v.tz });
    }
    catch (e) {
        throw new UsageError((0, util_js_1.errorMessage)(e));
    }
    const source = positionals[0] ?? '-';
    let text;
    if (source === '-')
        text = await readAll(o.stdin ?? process.stdin);
    else {
        try {
            if ((await (0, promises_1.stat)(source)).size > MAX_INPUT)
                throw new UsageError(`the message is over ${MAX_INPUT} bytes`);
            text = await (0, promises_1.readFile)(source, 'utf8');
        }
        catch (e) {
            throw e instanceof UsageError ? e : new UsageError(`cannot read ${source}: ${(0, util_js_1.errorMessage)(e)}`);
        }
    }
    const message = parseMessage(text.replace(/^\ufeff/, ''), v.json || source.endsWith('.json'));
    opts.images = Object.fromEntries(await Promise.all((v.file ?? []).map(attach)));
    const { png, ...result } = await (o.shoot ?? index_js_1.shootMessage)(message, opts);
    await (0, promises_1.writeFile)(v.out, png);
    out(JSON.stringify({ file: v.out, ...result }) + '\n');
}
/** Run the command and return its exit code. */
async function main(argv, o = {}) {
    const err = o.err ?? (t => void process.stderr.write(t));
    try {
        await run(argv, o, o.out ?? (t => void process.stdout.write(t)));
        return 0;
    }
    catch (e) {
        err(`discord-shot: ${(0, util_js_1.errorMessage)(e)}\n`);
        if (e instanceof UsageError)
            return 2;
        if (e instanceof index_js_1.ShotError)
            return e.code === 'NO_CHROMIUM' ? 3 : e.code === 'TIMEOUT' ? 4 : 5;
        return 5;
    }
}
