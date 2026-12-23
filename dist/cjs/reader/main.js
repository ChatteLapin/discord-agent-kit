"use strict";
// The discord-read command: argument parsing and the overall flow.
Object.defineProperty(exports, "__esModule", { value: true });
exports.main = main;
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const config_js_1 = require("./config.js");
const constants_js_1 = require("./constants.js");
const fetch_js_1 = require("./fetch.js");
const http_js_1 = require("./http.js");
const images_js_1 = require("./images.js");
const py_js_1 = require("./py.js");
const render_js_1 = require("./render.js");
const text_js_1 = require("./text.js");
const time_js_1 = require("./time.js");
const USAGE = "usage: discord-read [-h] [--limit N] [--since WHEN] [--grep TEXT] [--json] [--author-ids]\n" +
    "                    [--max-chars N] [--threads] [--thread ID] [--save-images DIR] target";
const HELP = `${USAGE}

Read recent messages from allowlisted Discord channels (REST GET only).

positional arguments:
  target             an alias from the config, or "list" to show the aliases

options:
  -h, --help         show this help message and exit
  --limit N          maximum number of messages (default ${constants_js_1.DEFAULT_LIMIT}, max ${constants_js_1.MAX_LIMIT})
  --since WHEN       only messages newer than this (30m / 6h / 2d / 2026-12-03T14:00)
  --grep TEXT        keep only fetched messages (within --limit / --since) whose text or author
                     contains TEXT, case-insensitively. This is not a search of the whole channel
  --json             print JSON (redacted the same way)
  --author-ids       with --json only: add the author's Discord user ID as author_id (for
                     matching members; not printed by default)
  --max-chars N      total size budget (default ${constants_js_1.TOTAL_MAX_CHARS}, max ${constants_js_1.MAX_TOTAL_CHARS}); the oldest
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
class UsageError extends Error {
}
function intArg(name, v, dflt) {
    if (v === undefined)
        return dflt;
    const n = (0, py_js_1.pyIntStr)(v);
    if (n === null)
        throw new UsageError(`argument ${name}: invalid int value: '${v}'`);
    // Out-of-range values are rejected later with exit code 3, as in the Python version
    return n > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER
        : n < BigInt(Number.MIN_SAFE_INTEGER) ? Number.MIN_SAFE_INTEGER : Number(n);
}
function parse(argv) {
    let parsed;
    try {
        parsed = (0, node_util_1.parseArgs)({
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
    }
    catch (e) {
        throw new UsageError(e instanceof Error ? e.message : String(e));
    }
    const v = parsed.values;
    if (v.help) {
        return { target: "", limit: constants_js_1.DEFAULT_LIMIT, json: false, authorIds: false, maxChars: constants_js_1.TOTAL_MAX_CHARS,
            threads: false, help: true };
    }
    if (parsed.positionals.length === 0)
        throw new UsageError("the following arguments are required: target");
    if (parsed.positionals.length > 1) {
        throw new UsageError(`unrecognized arguments: ${parsed.positionals.slice(1).join(" ")}`);
    }
    const args = {
        target: parsed.positionals[0] ?? "",
        limit: intArg("--limit", v.limit, constants_js_1.DEFAULT_LIMIT),
        json: v.json ?? false,
        authorIds: v["author-ids"] ?? false,
        maxChars: intArg("--max-chars", v["max-chars"], constants_js_1.TOTAL_MAX_CHARS),
        threads: v.threads ?? false,
        help: false,
    };
    if (v.since !== undefined)
        args.since = v.since;
    if (v.grep !== undefined)
        args.grep = v.grep;
    if (v.thread !== undefined)
        args.thread = v.thread;
    if (v["save-images"] !== undefined)
        args.saveImages = v["save-images"];
    return args;
}
function defaultSleep(seconds) {
    if (!(seconds >= 0))
        throw new RangeError("sleep length must be non-negative");
    return new Promise((r) => setTimeout(r, seconds * 1000));
}
function nonce() {
    // 128 bits, so a message cannot guess the closing tag (many guesses per message are possible)
    return (0, node_crypto_1.randomBytes)(16).toString("hex");
}
/** Run discord-read. Returns the exit code; never throws. */
async function main(argv, opts = {}) {
    const out = opts.out ?? process.stdout;
    const err = opts.err ?? process.stderr;
    let args;
    try {
        args = parse(argv);
    }
    catch (e) {
        const msg = e instanceof UsageError ? e.message : "invalid arguments";
        err.write(`${USAGE}\ndiscord-read: error: ${msg}\n`);
        return constants_js_1.EXIT_USAGE;
    }
    if (args.help) {
        out.write(HELP);
        return constants_js_1.EXIT_OK;
    }
    const sleep = opts.sleep ?? defaultSleep;
    const now = opts.now ?? new Date();
    try {
        const cfg = (0, config_js_1.loadConfig)(opts.configFile || process.env.DISCORD_READ_CONFIG || constants_js_1.DEFAULT_CONFIG_FILE);
        if (args.target === "list") {
            const aliases = [...cfg.channels.keys()].sort(py_js_1.cmpCodePoints);
            for (const alias of aliases) {
                const ch = cfg.channels.get(alias);
                out.write(`${alias}\t${ch?.guild ?? ""}\t${(0, py_js_1.pyStr)(Object.hasOwn(ch ?? {}, "purpose") ? ch?.purpose : "")}\n`);
            }
            return constants_js_1.EXIT_OK;
        }
        const note = cfg.rules !== undefined ? `${constants_js_1.NOTE_BASE} See ${(0, text_js_1.oneLine)(cfg.rules)}.` : constants_js_1.NOTE_BASE;
        if (!(args.limit >= 1 && args.limit <= constants_js_1.MAX_LIMIT)) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `--limit must be 1-${constants_js_1.MAX_LIMIT}`);
        }
        if (!(args.maxChars >= constants_js_1.MIN_TOTAL_CHARS && args.maxChars <= constants_js_1.MAX_TOTAL_CHARS)) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `--max-chars must be ${constants_js_1.MIN_TOTAL_CHARS}-${constants_js_1.MAX_TOTAL_CHARS}`);
        }
        if (args.thread !== undefined && !(0, py_js_1.asciiDigits)(args.thread)) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "--thread must be a thread ID (digits)");
        }
        if (args.authorIds && !args.json) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "--author-ids can only be used together with --json");
        }
        if (args.thread && args.threads) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "--thread and --threads cannot be used together");
        }
        let since = null;
        if (args.since !== undefined) { // an empty value is an error, not "no limit"
            try {
                since = (0, time_js_1.parseSince)(args.since, now);
            }
            catch (e) {
                if (e instanceof constants_js_1.ArgumentTypeError)
                    throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, e.message);
                throw e;
            }
        }
        const [channelId, guildId, tokenName] = (0, config_js_1.resolve)(cfg, args.target);
        if (args.saveImages !== undefined) {
            if (cfg.channels.get(args.target)?.attachments !== true) {
                throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `${args.target} does not allow saving images (attachments in the config)`);
            }
            if (args.threads) {
                throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "--save-images cannot be used with --threads (thread lists have no images)");
            }
        }
        const base = opts.tokenFile || process.env.DISCORD_READ_TOKEN_FILE || constants_js_1.DEFAULT_TOKEN_FILE;
        const token = (0, config_js_1.loadToken)((0, config_js_1.tokenPath)(base, tokenName));
        const http = opts.http ?? ((req) => (0, http_js_1.fetchGet)(req));
        let label = args.target;
        let saveDir = null;
        if (args.saveImages !== undefined)
            saveDir = (0, images_js_1.checkSaveDir)(args.saveImages);
        let readId;
        if (args.thread) {
            // Check the thread's parent (= the allowlisted channel) and guild from the thread itself
            await (0, fetch_js_1.checkThread)(args.thread, channelId, guildId, token, http, sleep);
            readId = args.thread;
            label = `${args.target}/${args.thread}`;
        }
        else {
            const ch = await (0, fetch_js_1.checkGuild)(channelId, guildId, token, http, sleep);
            if (args.threads || constants_js_1.FORUM_TYPES.includes((0, py_js_1.get)(ch, "type"))) {
                if (saveDir !== null) {
                    throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "in a forum, use --save-images together with --thread");
                }
                let trecs = (0, fetch_js_1.threadRecords)(await (0, fetch_js_1.fetchThreads)(channelId, guildId, args.limit, since, token, http, sleep));
                if (args.grep) {
                    const g = args.grep.toLowerCase();
                    trecs = trecs.filter((r) => r.name.toLowerCase().includes(g));
                }
                out.write(args.json ? (0, render_js_1.renderThreadsJson)(args.target, trecs, now, note)
                    : (0, render_js_1.renderThreadsText)(args.target, trecs, now, nonce(), note));
                return constants_js_1.EXIT_OK;
            }
            readId = channelId;
        }
        const msgs = await (0, fetch_js_1.fetchMessages)(readId, args.limit, since, token, http, sleep);
        const recsAll = (0, text_js_1.toRecords)(msgs, args.authorIds);
        let pairs = recsAll.map((r, i) => [r, msgs[i]]);
        if (args.grep) {
            const g = args.grep.toLowerCase();
            pairs = pairs.filter(([r]) => r.text.toLowerCase().includes(g) || r.author.toLowerCase().includes(g));
        }
        const [recs, omitted] = (0, text_js_1.applyBudget)(pairs.map(([r]) => r), args.maxChars);
        if (saveDir !== null) {
            // The budget keeps the newest records, i.e. the tail of pairs
            await (0, images_js_1.saveImages)(pairs.slice(omitted), saveDir, opts.download ?? ((req) => (0, http_js_1.fetchImage)(req)), err);
        }
        out.write(args.json ? (0, render_js_1.renderJson)(label, recs, omitted, now, note)
            : (0, render_js_1.renderText)(label, recs, omitted, now, nonce(), note));
        return constants_js_1.EXIT_OK;
    }
    catch (e) {
        if (e instanceof constants_js_1.ReadError) {
            err.write(`discord-read: ${e.message}\n`);
            return e.code;
        }
        // Only the type name: a stack trace or message could carry the token or message content
        const name = e instanceof Error ? e.constructor.name : typeof e;
        err.write(`discord-read: unexpected failure (${name})\n`);
        return constants_js_1.EXIT_HTTP;
    }
}
