// The discord-read command: argument parsing and the overall flow.

import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";

import { loadConfig, loadToken, resolve, tokenPath } from "./config.js";
import {
  ArgumentTypeError, DEFAULT_CONFIG_FILE, DEFAULT_LIMIT, DEFAULT_TOKEN_FILE, EXIT_CONFIG, EXIT_HTTP, EXIT_OK,
  EXIT_USAGE, FORUM_TYPES, MAX_LIMIT, MAX_TOTAL_CHARS, MIN_TOTAL_CHARS, NOTE_BASE, ReadError, TOTAL_MAX_CHARS,
} from "./constants.js";
import { checkGuild, checkThread, fetchMessages, fetchThreads, threadRecords } from "./fetch.js";
import { fetchGet, fetchImage, type HttpGet, type Sleep } from "./http.js";
import { checkSaveDir, saveImages, type Writer } from "./images.js";
import { asciiDigits, cmpCodePoints, get, pyIntStr, pyStr } from "./py.js";
import { renderJson, renderText, renderThreadsJson, renderThreadsText } from "./render.js";
import { applyBudget, type MessageRecord, oneLine, toRecords } from "./text.js";
import { parseSince } from "./time.js";

export interface MainOptions {
  /** Discord REST transport (default: fetch). */
  http?: HttpGet;
  /** CDN transport for --save-images (default: fetch with manual, CDN-only redirects). */
  download?: HttpGet;
  sleep?: Sleep;
  now?: Date;
  /** Base token file (default: $DISCORD_READ_TOKEN_FILE or ~/.config/discord-read/token). */
  tokenFile?: string;
  /** Config file (default: $DISCORD_READ_CONFIG or ~/.config/discord-read/channels.json). */
  configFile?: string;
  out?: Writer;
  err?: Writer;
}

const USAGE =
  "usage: discord-read [-h] [--limit N] [--since WHEN] [--grep TEXT] [--json] [--author-ids]\n" +
  "                    [--max-chars N] [--threads] [--thread ID] [--save-images DIR] target";

const HELP = `${USAGE}

Read recent messages from allowlisted Discord channels (REST GET only).

positional arguments:
  target             an alias from the config, or "list" to show the aliases

options:
  -h, --help         show this help message and exit
  --limit N          maximum number of messages (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})
  --since WHEN       only messages newer than this (30m / 6h / 2d / 2026-12-03T14:00)
  --grep TEXT        keep only fetched messages (within --limit / --since) whose text or author
                     contains TEXT, case-insensitively. This is not a search of the whole channel
  --json             print JSON (redacted the same way)
  --author-ids       with --json only: add the author's Discord user ID as author_id (for
                     matching members; not printed by default)
  --max-chars N      total size budget (default ${TOTAL_MAX_CHARS}, max ${MAX_TOTAL_CHARS}); the oldest
                     messages are dropped beyond it
  --threads          list the threads under this channel instead of messages (forums always do)
  --thread ID        read a thread under this channel (IDs come from --threads)
  --save-images DIR  save the image attachments of the messages read to DIR
                     (<message id>-<index>.<ext>, mode 600). Only for channels with
                     "attachments": true; DIR must be outside git or ignored by it

config: $DISCORD_READ_CONFIG or ~/.config/discord-read/channels.json
token:  $DISCORD_READ_TOKEN_FILE or ~/.config/discord-read/token (mode 600)
exit codes: 0 ok, 2 usage error, 3 config/allowlist/token, 4 Discord 401/403, 5 other failure
`;

class UsageError extends Error {}

interface Args {
  target: string;
  limit: number;
  since?: string;
  grep?: string;
  json: boolean;
  authorIds: boolean;
  maxChars: number;
  threads: boolean;
  thread?: string;
  saveImages?: string;
  help: boolean;
}

function intArg(name: string, v: string | undefined, dflt: number): number {
  if (v === undefined) return dflt;
  const n = pyIntStr(v);
  if (n === null) throw new UsageError(`argument ${name}: invalid int value: '${v}'`);
  // Out-of-range values are rejected later with exit code 3, as in the Python version
  return n > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER
    : n < BigInt(Number.MIN_SAFE_INTEGER) ? Number.MIN_SAFE_INTEGER : Number(n);
}

function parse(argv: string[]): Args {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        limit: { type: "string" },
        since: { type: "string" },
        grep: { type: "string" },
        json: { type: "boolean" },
        "author-ids": { type: "boolean" },
        "max-chars": { type: "string" },
        threads: { type: "boolean" },
        thread: { type: "string" },
        "save-images": { type: "string" },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const v = parsed.values;
  if (v.help) {
    return { target: "", limit: DEFAULT_LIMIT, json: false, authorIds: false, maxChars: TOTAL_MAX_CHARS,
      threads: false, help: true };
  }
  if (parsed.positionals.length === 0) throw new UsageError("the following arguments are required: target");
  if (parsed.positionals.length > 1) {
    throw new UsageError(`unrecognized arguments: ${parsed.positionals.slice(1).join(" ")}`);
  }
  const args: Args = {
    target: parsed.positionals[0] ?? "",
    limit: intArg("--limit", v.limit, DEFAULT_LIMIT),
    json: v.json ?? false,
    authorIds: v["author-ids"] ?? false,
    maxChars: intArg("--max-chars", v["max-chars"], TOTAL_MAX_CHARS),
    threads: v.threads ?? false,
    help: false,
  };
  if (v.since !== undefined) args.since = v.since;
  if (v.grep !== undefined) args.grep = v.grep;
  if (v.thread !== undefined) args.thread = v.thread;
  if (v["save-images"] !== undefined) args.saveImages = v["save-images"];
  return args;
}

function defaultSleep(seconds: number): Promise<void> {
  if (!(seconds >= 0)) throw new RangeError("sleep length must be non-negative");
  return new Promise((r) => setTimeout(r, seconds * 1000));
}

function nonce(): string {
  // 128 bits, so a message cannot guess the closing tag (many guesses per message are possible)
  return randomBytes(16).toString("hex");
}

/** Run discord-read. Returns the exit code; never throws. */
export async function main(argv: string[], opts: MainOptions = {}): Promise<number> {
  const out = opts.out ?? process.stdout;
  const err = opts.err ?? process.stderr;
  let args: Args;
  try {
    args = parse(argv);
  } catch (e) {
    const msg = e instanceof UsageError ? e.message : "invalid arguments";
    err.write(`${USAGE}\ndiscord-read: error: ${msg}\n`);
    return EXIT_USAGE;
  }
  if (args.help) {
    out.write(HELP);
    return EXIT_OK;
  }
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? new Date();
  try {
    const cfg = loadConfig(opts.configFile || process.env.DISCORD_READ_CONFIG || DEFAULT_CONFIG_FILE);
    if (args.target === "list") {
      const aliases = [...cfg.channels.keys()].sort(cmpCodePoints);
      for (const alias of aliases) {
        const ch = cfg.channels.get(alias);
        out.write(`${alias}\t${ch?.guild ?? ""}\t${pyStr(Object.hasOwn(ch ?? {}, "purpose") ? ch?.purpose : "")}\n`);
      }
      return EXIT_OK;
    }
    const note = cfg.rules !== undefined ? `${NOTE_BASE} See ${oneLine(cfg.rules)}.` : NOTE_BASE;
    if (!(args.limit >= 1 && args.limit <= MAX_LIMIT)) {
      throw new ReadError(EXIT_CONFIG, `--limit must be 1-${MAX_LIMIT}`);
    }
    if (!(args.maxChars >= MIN_TOTAL_CHARS && args.maxChars <= MAX_TOTAL_CHARS)) {
      throw new ReadError(EXIT_CONFIG, `--max-chars must be ${MIN_TOTAL_CHARS}-${MAX_TOTAL_CHARS}`);
    }
    if (args.thread !== undefined && !asciiDigits(args.thread)) {
      throw new ReadError(EXIT_CONFIG, "--thread must be a thread ID (digits)");
    }
    if (args.authorIds && !args.json) {
      throw new ReadError(EXIT_CONFIG, "--author-ids can only be used together with --json");
    }
    if (args.thread && args.threads) {
      throw new ReadError(EXIT_CONFIG, "--thread and --threads cannot be used together");
    }
    let since: Date | null = null;
    if (args.since !== undefined) { // an empty value is an error, not "no limit"
      try {
        since = parseSince(args.since, now);
      } catch (e) {
        if (e instanceof ArgumentTypeError) throw new ReadError(EXIT_CONFIG, e.message);
        throw e;
      }
    }
    const [channelId, guildId, tokenName] = resolve(cfg, args.target);
    if (args.saveImages !== undefined) {
      if (cfg.channels.get(args.target)?.attachments !== true) {
        throw new ReadError(EXIT_CONFIG,
          `${args.target} does not allow saving images (attachments in the config)`);
      }
      if (args.threads) {
        throw new ReadError(EXIT_CONFIG, "--save-images cannot be used with --threads (thread lists have no images)");
      }
    }
    const base = opts.tokenFile || process.env.DISCORD_READ_TOKEN_FILE || DEFAULT_TOKEN_FILE;
    const token = loadToken(tokenPath(base, tokenName));
    const http: HttpGet = opts.http ?? ((req) => fetchGet(req));
    let label = args.target;
    let saveDir: string | null = null;
    if (args.saveImages !== undefined) saveDir = checkSaveDir(args.saveImages);
    let readId: string;
    if (args.thread) {
      // Check the thread's parent (= the allowlisted channel) and guild from the thread itself
      await checkThread(args.thread, channelId, guildId, token, http, sleep);
      readId = args.thread;
      label = `${args.target}/${args.thread}`;
    } else {
      const ch = await checkGuild(channelId, guildId, token, http, sleep);
      if (args.threads || FORUM_TYPES.includes(get(ch, "type") as number)) {
        if (saveDir !== null) {
          throw new ReadError(EXIT_CONFIG, "in a forum, use --save-images together with --thread");
        }
        let trecs = threadRecords(await fetchThreads(channelId, guildId, args.limit, since, token, http, sleep));
        if (args.grep) {
          const g = args.grep.toLowerCase();
          trecs = trecs.filter((r) => r.name.toLowerCase().includes(g));
        }
        out.write(args.json ? renderThreadsJson(args.target, trecs, now, note)
          : renderThreadsText(args.target, trecs, now, nonce(), note));
        return EXIT_OK;
      }
      readId = channelId;
    }
    const msgs = await fetchMessages(readId, args.limit, since, token, http, sleep);
    const recsAll = toRecords(msgs, args.authorIds);
    let pairs: Array<[MessageRecord, unknown]> = recsAll.map((r, i) => [r, msgs[i]]);
    if (args.grep) {
      const g = args.grep.toLowerCase();
      pairs = pairs.filter(([r]) => r.text.toLowerCase().includes(g) || r.author.toLowerCase().includes(g));
    }
    const [recs, omitted] = applyBudget(pairs.map(([r]) => r), args.maxChars);
    if (saveDir !== null) {
      // The budget keeps the newest records, i.e. the tail of pairs
      await saveImages(pairs.slice(omitted), saveDir, opts.download ?? ((req) => fetchImage(req)), err);
    }
    out.write(args.json ? renderJson(label, recs, omitted, now, note)
      : renderText(label, recs, omitted, now, nonce(), note));
    return EXIT_OK;
  } catch (e) {
    if (e instanceof ReadError) {
      err.write(`discord-read: ${e.message}\n`);
      return e.code;
    }
    // Only the type name: a stack trace or message could carry the token or message content
    const name = e instanceof Error ? e.constructor.name : typeof e;
    err.write(`discord-read: unexpected failure (${name})\n`);
    return EXIT_HTTP;
  }
}
