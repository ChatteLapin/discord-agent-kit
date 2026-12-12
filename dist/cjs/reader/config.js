"use strict";
// The config (allowlist of channel aliases) and the bot token files.
Object.defineProperty(exports, "__esModule", { value: true });
exports.expandUser = expandUser;
exports.loadToken = loadToken;
exports.loadConfig = loadConfig;
exports.resolve = resolve;
exports.tokenPath = tokenPath;
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const constants_js_1 = require("./constants.js");
const py_js_1 = require("./py.js");
const TOKEN_CHARS = /^[A-Za-z0-9._-]+$/;
// File names allowed in guilds.<name>.token. They are resolved next to the base token file only,
// so the config cannot make the reader send some other file to Discord as a token.
const TOKEN_NAME = /^token(?:-[a-z0-9]+)?$/;
/** os.path.expanduser for "~" and "~/...". */
function expandUser(p) {
    if (p === "~")
        return process.env.HOME || (0, node_os_1.homedir)();
    if (p.startsWith("~/"))
        return (0, node_path_1.join)(process.env.HOME || (0, node_os_1.homedir)(), p.slice(2));
    return p;
}
function errName(e) {
    return e instanceof Error ? e.constructor.name : typeof e;
}
function decodeUtf8(buf) {
    // fatal: invalid UTF-8 is an error; ignoreBOM: keep a BOM so it is rejected like in Python
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf);
}
function loadToken(path) {
    const p = expandUser(path);
    let mode;
    try {
        mode = (0, node_fs_1.statSync)(p).mode;
    }
    catch (e) {
        if (e.code === "ENOENT") {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `token file not found: ${path} (see the README for setup)`);
        }
        throw e;
    }
    if (mode & 0o077) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `token file permissions are looser than 600: ${path} (fix with chmod 600)`);
    }
    let token;
    try {
        token = (0, py_js_1.pyStrip)(decodeUtf8((0, node_fs_1.readFileSync)(p)));
    }
    catch {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `cannot read the token file: ${path}`);
    }
    if (!token)
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `token file is empty: ${path}`);
    if (!TOKEN_CHARS.test(token)) {
        // Two lines pasted, stray spaces... Never echo the content (it would end up in errors).
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `token file does not look like a token (stray line break or space?): ${path}`);
    }
    return token;
}
function loadConfig(path) {
    const p = expandUser(path);
    let raw;
    try {
        raw = (0, node_fs_1.readFileSync)(p);
    }
    catch (e) {
        if (e.code === "ENOENT") {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config not found: ${path}`);
        }
        throw e;
    }
    const text = decodeUtf8(raw); // invalid UTF-8 is an unexpected failure, as in the Python version
    let cfg;
    try {
        cfg = JSON.parse(text);
    }
    catch (e) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config is not valid JSON: ${path}: ${e instanceof Error ? e.message : errName(e)}`);
    }
    const guilds = (0, py_js_1.get)(cfg, "guilds");
    const channels = (0, py_js_1.get)(cfg, "channels");
    if (!(0, py_js_1.isDict)(guilds) || !(0, py_js_1.isDict)(channels)) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, 'config needs "guilds" and "channels" objects');
    }
    const rules = (0, py_js_1.get)(cfg, "rules");
    if (rules !== undefined && typeof rules !== "string") {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, 'config "rules" must be a string (a path)');
    }
    const norm = new Map();
    for (const [name, value] of Object.entries(guilds)) {
        // "name": "ID" or "name": {"id": "ID", "token": "token-xxx"}
        const g = typeof value === "string" ? { id: value } : value;
        if (!(0, py_js_1.isDict)(g) || typeof (0, py_js_1.getOr)(g, "id", "") !== "string") {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config guilds.${name} must be an ID string or {"id": …, "token": …}`);
        }
        const tok = (0, py_js_1.getOr)(g, "token", null);
        if (tok !== null && !(typeof tok === "string" && TOKEN_NAME.test(tok))) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config guilds.${name}.token must be "token" or "token-<lowercase letters/digits>"`);
        }
        norm.set(name, { id: (0, py_js_1.getOr)(g, "id", ""), token: tok });
    }
    const chans = new Map();
    for (const [alias, ch] of Object.entries(channels)) {
        if (!(0, py_js_1.isDict)(ch) || !(0, py_js_1.asciiDigits)(idString((0, py_js_1.getOr)(ch, "id", "")))) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config channel ${alias}: id is not numeric`);
        }
        const guild = (0, py_js_1.get)(ch, "guild");
        if (Array.isArray(guild) || (0, py_js_1.isDict)(guild)) {
            throw new TypeError("unhashable type"); // Python: `list in dict` raises TypeError
        }
        if (typeof guild !== "string" || !Object.hasOwn(guilds, guild)) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config channel ${alias}: guild is not in guilds`);
        }
        if (Object.hasOwn(ch, "attachments") && typeof ch.attachments !== "boolean") {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config channel ${alias}: attachments must be true or false`);
        }
        chans.set(alias, ch);
    }
    const out = { guilds: norm, channels: chans };
    if (typeof rules === "string")
        out.rules = rules;
    return out;
}
/**
 * str(id) for a channel ID. JSON numbers above 2^53 lose precision in JavaScript, so a numeric
 * ID is only accepted when it is a safe integer (a different channel must never be read).
 */
function idString(id) {
    if (typeof id === "number" && !Number.isSafeInteger(id))
        return "";
    return (0, py_js_1.pyStr)(id);
}
/** Alias -> [channelId, guildId, token file name]. Stops when the alias is not in the config. */
function resolve(cfg, alias) {
    if ((0, py_js_1.asciiDigits)(alias)) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, "raw channel IDs are not accepted; use an alias from the config (discord-read list)");
    }
    const ch = cfg.channels.get(alias);
    if (ch === undefined) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `not in the config: ${alias} (discord-read list shows the aliases)`);
    }
    const g = cfg.guilds.get(ch.guild);
    const guildId = g?.id || "";
    if (!(0, py_js_1.asciiDigits)(guildId)) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `config guilds.${ch.guild} is not set`);
    }
    return [idString(ch.id), guildId, g?.token ?? null];
}
/** The token file `name` in the same directory as the base token file (base itself when no name). */
function tokenPath(base, name) {
    if (!name)
        return base;
    return (0, node_path_1.join)((0, node_path_1.dirname)(expandUser(base)), name);
}
