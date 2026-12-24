// The discord-shot command.

import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { parseArgs } from 'node:util';

import { errorMessage } from '../bot/util.js';
import { ShotError, shootMessage, type ShotMessage, type ShotOptions } from './index.js';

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
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.avif': 'avif',
};

class UsageError extends Error {}

export interface ShotMainOptions {
  stdin?: AsyncIterable<Buffer | string>;
  out?: (text: string) => void;
  err?: (text: string) => void;
  /** Takes the picture. For tests. */
  shoot?: typeof shootMessage;
  /** Stops the command: the browser and its files are removed. */
  signal?: AbortSignal;
}

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of stream) {
    parts.push(Buffer.from(part));
    size += part.length;
    if (size > MAX_INPUT) throw new UsageError(`the message is over ${MAX_INPUT} bytes`);
  }
  return Buffer.concat(parts).toString('utf8');
}

function number(name: string, value: string | undefined, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (value.trim() === '' || !(n >= min && n <= max)) throw new UsageError(`--${name} must be between ${min} and ${max}`);
  return n;
}

function parseMessage(text: string, json: boolean): ShotMessage | ShotMessage[] {
  if (!json) return text;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new UsageError(`the message is not JSON: ${errorMessage(e)}`);
  }
  const ok = (v: unknown): boolean => typeof v === 'string' || (typeof v === 'object' && v !== null && !Array.isArray(v));
  if (Array.isArray(value) ? value.length === 0 || !value.every(ok) : !ok(value)) {
    throw new UsageError('the JSON must be a message payload, or an array of them');
  }
  return value as ShotMessage | ShotMessage[];
}

/** A file given with --file. Only images carry data; others are drawn by name. */
async function attach(path: string): Promise<[string, string]> {
  const type = IMAGE_TYPES[extname(path).toLowerCase()];
  try {
    const { size } = await stat(path);
    if (!type) return [basename(path), ''];
    if (size > MAX_FILE) throw new UsageError(`${path} is over ${MAX_FILE} bytes`);
    return [basename(path), `data:image/${type};base64,${(await readFile(path)).toString('base64')}`];
  } catch (e) {
    throw e instanceof UsageError ? e : new UsageError(`cannot read ${path}: ${errorMessage(e)}`);
  }
}

async function run(argv: string[], o: ShotMainOptions, out: (text: string) => void): Promise<void> {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' }, json: { type: 'boolean' }, file: { type: 'string', multiple: true },
        split: { type: 'boolean' }, width: { type: 'string' }, scale: { type: 'string' }, light: { type: 'boolean' },
        name: { type: 'string' }, time: { type: 'string' }, locale: { type: 'string' }, tz: { type: 'string' },
        timeout: { type: 'string' }, 'no-sandbox': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    throw new UsageError(errorMessage(e));
  }
  const { values: v, positionals } = args;
  if (v.help) return out(HELP);
  if (positionals.length > 1) throw new UsageError('give one FILE');
  if (!v.out) throw new UsageError('say where to write the picture: -o PNG');
  const opts: ShotOptions = {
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
  } catch (e) {
    throw new UsageError(errorMessage(e));
  }
  const source = positionals[0] ?? '-';
  let text: string;
  if (source === '-') text = await readAll(o.stdin ?? process.stdin);
  else {
    try {
      if ((await stat(source)).size > MAX_INPUT) throw new UsageError(`the message is over ${MAX_INPUT} bytes`);
      text = await readFile(source, 'utf8');
    } catch (e) {
      throw e instanceof UsageError ? e : new UsageError(`cannot read ${source}: ${errorMessage(e)}`);
    }
  }
  const message = parseMessage(text.replace(/^\ufeff/, ''), v.json || source.endsWith('.json'));
  opts.images = Object.fromEntries(await Promise.all((v.file ?? []).map(attach)));
  const { png, ...result } = await (o.shoot ?? shootMessage)(message, opts);
  await writeFile(v.out, png);
  out(JSON.stringify({ file: v.out, ...result }) + '\n');
}

/** Run the command and return its exit code. */
export async function main(argv: string[], o: ShotMainOptions = {}): Promise<number> {
  const err = o.err ?? (t => void process.stderr.write(t));
  try {
    await run(argv, o, o.out ?? (t => void process.stdout.write(t)));
    return 0;
  } catch (e) {
    err(`discord-shot: ${errorMessage(e)}\n`);
    if (e instanceof UsageError) return 2;
    if (e instanceof ShotError) return e.code === 'NO_CHROMIUM' ? 3 : e.code === 'TIMEOUT' ? 4 : 5;
    return 5;
  }
}
