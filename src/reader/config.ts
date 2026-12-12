// The config (allowlist of channel aliases) and the bot token files.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { EXIT_CONFIG, ReadError } from "./constants.js";
import { asciiDigits, get, getOr, isDict, pyStr, pyStrip } from "./py.js";

const TOKEN_CHARS = /^[A-Za-z0-9._-]+$/;
// File names allowed in guilds.<name>.token. They are resolved next to the base token file only,
// so the config cannot make the reader send some other file to Discord as a token.
const TOKEN_NAME = /^token(?:-[a-z0-9]+)?$/;

export interface GuildEntry {
  id: string;
  token: string | null;
}

export interface ChannelEntry {
  id: unknown;
  guild: string;
  purpose?: unknown;
  attachments?: boolean;
  [key: string]: unknown;
}

export interface Config {
  guilds: Map<string, GuildEntry>;
  channels: Map<string, ChannelEntry>;
  /** Optional path to the reader's usage rules, appended to the NOTE line. */
  rules?: string;
}

/** os.path.expanduser for "~" and "~/...". */
export function expandUser(p: string): string {
  if (p === "~") return process.env.HOME || homedir();
  if (p.startsWith("~/")) return join(process.env.HOME || homedir(), p.slice(2));
  return p;
}

function errName(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

function decodeUtf8(buf: Uint8Array): string {
  // fatal: invalid UTF-8 is an error; ignoreBOM: keep a BOM so it is rejected like in Python
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf);
}

export function loadToken(path: string): string {
  const p = expandUser(path);
  let mode: number;
  try {
    mode = statSync(p).mode;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ReadError(EXIT_CONFIG, `token file not found: ${path} (see the README for setup)`);
    }
    throw e;
  }
  if (mode & 0o077) {
    throw new ReadError(EXIT_CONFIG, `token file permissions are looser than 600: ${path} (fix with chmod 600)`);
  }
  let token: string;
  try {
    token = pyStrip(decodeUtf8(readFileSync(p)));
  } catch {
    throw new ReadError(EXIT_CONFIG, `cannot read the token file: ${path}`);
  }
  if (!token) throw new ReadError(EXIT_CONFIG, `token file is empty: ${path}`);
  if (!TOKEN_CHARS.test(token)) {
    // Two lines pasted, stray spaces... Never echo the content (it would end up in errors).
    throw new ReadError(EXIT_CONFIG,
      `token file does not look like a token (stray line break or space?): ${path}`);
  }
  return token;
}

export function loadConfig(path: string): Config {
  const p = expandUser(path);
  let raw: Uint8Array;
  try {
    raw = readFileSync(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ReadError(EXIT_CONFIG, `config not found: ${path}`);
    }
    throw e;
  }
  const text = decodeUtf8(raw); // invalid UTF-8 is an unexpected failure, as in the Python version
  let cfg: unknown;
  try {
    cfg = JSON.parse(text);
  } catch (e) {
    throw new ReadError(EXIT_CONFIG, `config is not valid JSON: ${path}: ${e instanceof Error ? e.message : errName(e)}`);
  }
  const guilds = get(cfg, "guilds");
  const channels = get(cfg, "channels");
  if (!isDict(guilds) || !isDict(channels)) {
    throw new ReadError(EXIT_CONFIG, 'config needs "guilds" and "channels" objects');
  }
  const rules = get(cfg, "rules");
  if (rules !== undefined && typeof rules !== "string") {
    throw new ReadError(EXIT_CONFIG, 'config "rules" must be a string (a path)');
  }
  const norm = new Map<string, GuildEntry>();
  for (const [name, value] of Object.entries(guilds)) {
    // "name": "ID" or "name": {"id": "ID", "token": "token-xxx"}
    const g: unknown = typeof value === "string" ? { id: value } : value;
    if (!isDict(g) || typeof getOr(g, "id", "") !== "string") {
      throw new ReadError(EXIT_CONFIG, `config guilds.${name} must be an ID string or {"id": …, "token": …}`);
    }
    const tok = getOr(g, "token", null);
    if (tok !== null && !(typeof tok === "string" && TOKEN_NAME.test(tok))) {
      throw new ReadError(EXIT_CONFIG,
        `config guilds.${name}.token must be "token" or "token-<lowercase letters/digits>"`);
    }
    norm.set(name, { id: getOr(g, "id", "") as string, token: tok as string | null });
  }
  const chans = new Map<string, ChannelEntry>();
  for (const [alias, ch] of Object.entries(channels)) {
    if (!isDict(ch) || !asciiDigits(idString(getOr(ch, "id", "")))) {
      throw new ReadError(EXIT_CONFIG, `config channel ${alias}: id is not numeric`);
    }
    const guild = get(ch, "guild");
    if (Array.isArray(guild) || isDict(guild)) {
      throw new TypeError("unhashable type"); // Python: `list in dict` raises TypeError
    }
    if (typeof guild !== "string" || !Object.hasOwn(guilds, guild)) {
      throw new ReadError(EXIT_CONFIG, `config channel ${alias}: guild is not in guilds`);
    }
    if (Object.hasOwn(ch, "attachments") && typeof ch.attachments !== "boolean") {
      throw new ReadError(EXIT_CONFIG, `config channel ${alias}: attachments must be true or false`);
    }
    chans.set(alias, ch as ChannelEntry);
  }
  const out: Config = { guilds: norm, channels: chans };
  if (typeof rules === "string") out.rules = rules;
  return out;
}

/**
 * str(id) for a channel ID. JSON numbers above 2^53 lose precision in JavaScript, so a numeric
 * ID is only accepted when it is a safe integer (a different channel must never be read).
 */
function idString(id: unknown): string {
  if (typeof id === "number" && !Number.isSafeInteger(id)) return "";
  return pyStr(id);
}

/** Alias -> [channelId, guildId, token file name]. Stops when the alias is not in the config. */
export function resolve(cfg: Config, alias: string): [string, string, string | null] {
  if (asciiDigits(alias)) {
    throw new ReadError(EXIT_CONFIG,
      "raw channel IDs are not accepted; use an alias from the config (discord-read list)");
  }
  const ch = cfg.channels.get(alias);
  if (ch === undefined) {
    throw new ReadError(EXIT_CONFIG, `not in the config: ${alias} (discord-read list shows the aliases)`);
  }
  const g = cfg.guilds.get(ch.guild);
  const guildId = g?.id || "";
  if (!asciiDigits(guildId)) {
    throw new ReadError(EXIT_CONFIG, `config guilds.${ch.guild} is not set`);
  }
  return [idString(ch.id), guildId, g?.token ?? null];
}

/** The token file `name` in the same directory as the base token file (base itself when no name). */
export function tokenPath(base: string, name: string | null): string {
  if (!name) return base;
  return join(dirname(expandUser(base)), name);
}
