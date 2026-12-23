// Extracting text from messages, sanitising it and redacting secrets / personal data.
//
// The redaction patterns were ported from Python's `re`, where \w, \d, \s and \b are Unicode-aware
// on str patterns and re.I adds a few non-ASCII case matches. JavaScript's are ASCII-only, so the
// classes below spell out the Python meaning explicitly (all patterns use the `u` flag):
//   \d  -> \p{Nd}                       (Python: Unicode decimal digits)
//   \w  -> [\p{L}\p{N}_]                (Python: str.isalnum() or "_")
//   \s  -> PY_SPACE                     (Python: str.isspace(), includes \x1c-\x1f and \x85)
//   \b  -> lookarounds over [\p{L}\p{N}_]
//   re.I on ASCII letters -> explicit classes; Python also matches "\u0130" "\u0131" for i/I, "\u017f" for s/S
//   and the Kelvin sign "K" for k/K, both in literals and in ranges such as [A-Za-z] or [!-~].

import { KEY, MSG_MAX_CHARS, PII, TOTAL_MAX_CHARS } from "./constants.js";
import {
  asciiDigits, cpLen, cpSlice, type Dict, get, getOr, isDict, or, PY_SPACE_CHARS, pyIter, pyJoin, pyStr,
  truthy,
} from "./py.js";
import { formatUnixSeconds, localIsoSeconds, parseTs } from "./time.js";

const W = "[\\p{L}\\p{N}_]";
const D = "\\p{Nd}";
const S = `[${PY_SPACE_CHARS}]`;
const NOT_S = `[^${PY_SPACE_CHARS}]`;
const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
// Characters that Python's re.I matches in addition to ASCII letters
const I_EXTRA: Record<string, string> = { i: "\u0130\u0131", s: "\u017f", k: "\u212a" };
const ALNUM_I = "A-Za-z0-9\u0130\u0131\u017f\u212a";
const PRINTABLE_I = "!-~\u0130\u0131\u017f\u212a";

/** A case-insensitive ASCII word, matched the way Python's re.I matches it. */
function ci(word: string): string {
  let out = "";
  for (const c of word) {
    if (/[A-Za-z]/.test(c)) {
      const lo = c.toLowerCase();
      out += `[${lo}${c.toUpperCase()}${I_EXTRA[lo] ?? ""}]`;
    } else {
      out += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    }
  }
  return out;
}

const re = (src: string): RegExp => new RegExp(src, "gu");

// Applied in order: secret shapes first, personal-data shapes after.
export const REDACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  // Discord webhook URLs (re.I)
  [re(`${ci("http")}${ci("s")}?://(?:[\\p{L}\\p{N}_-]+\\.)?${ci("discord")}(?:${ci("app")})?\\.${ci("com")}` +
    `/${ci("api")}(?:/${ci("v")}${D}+)?/${ci("webhooks")}/${NOT_S}+`), KEY],
  // Discord bot tokens
  [re(`${B}[A-Za-z0-9_-]{23,28}\\.[A-Za-z0-9_-]{6,7}\\.[A-Za-z0-9_-]{27,}`), KEY],
  // JWT
  [re(`${B}eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`), KEY],
  [re(`${B}(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}`), KEY],
  [re(`${B}(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})`), KEY],
  [re(`${B}xox[abprs]-[A-Za-z0-9-]{10,}`), KEY],
  [re(`${B}AKIA[0-9A-Z]{16}${B}`), KEY],
  // key=value, also quoted as in JSON. A lookbehind instead of \b so prefixes such as read_token=… are caught too.
  // Only ASCII values of 6+ characters (prose such as "token: expired" in other scripts stays).
  [re(`(?<![${ALNUM_I}])(${ci("password")}|${ci("passwd")}|${ci("pwd")}|${ci("secret")}|${ci("token")}|` +
    `${ci("api")}[_-]?${ci("key")})(["']?${S}*[:=]${S}*["']?)[${PRINTABLE_I}]{6,}`), "$1$2" + KEY],
  // e-mail addresses
  [re(`[\\p{L}\\p{N}_.+-]+@[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)+`), PII],
  // card numbers with separators
  [re(`(?<!${D})${D}{4}[ -]${D}{4}[ -]${D}{4}[ -]${D}{1,7}(?!${D})`), PII],
  // phone numbers (Japanese formats)
  [re(`(?<!${D})(?:0${D}{1,4}-${D}{1,4}-${D}{3,4}|0[5789]0${D}{8}|\\+81[- ]?${D}{1,4}[- ]?${D}{1,4}[- ]?${D}{3,4})(?!${D})`),
    PII],
  // 12-digit national IDs and 13-16 digit card numbers. 17+ digit Discord IDs and 13-digit
  // numbers starting with 1 (Unix epoch milliseconds) are kept.
  [re(`(?<![${D}.])(?!1${D}{12}(?![${D}.]))${D}{12,16}(?![${D}.])`), PII],
];
// 32+ character runs mixing letters and digits (API keys...). Git SHAs and long slugs are kept.
const LONG_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
const HEX_DIGEST = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// Line separators become \n; other control and bidi characters are removed (no forged lines), and so are
// tag characters (U+E0000-E007F): invisible to people, but a model can read text hidden in them.
const LINE_BREAKS = /\r\n|[\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/g;
const CONTROL_CHARS = /[\x00-\x08\x0e-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]|\udb40[\udc00-\udc7f]/g;

export function componentTexts(comps: unknown): unknown[] {
  const out: unknown[] = [];
  for (const c of pyIter(comps)) {
    if (!isDict(c)) continue;
    const t = get(c, "type");
    if (t === 10 && truthy(get(c, "content"))) { // Text Display
      out.push(c.content);
    } else if (t === 2 && truthy(get(c, "label"))) { // Button
      out.push(`[button: ${pyStr(c.label)}]`);
    } else if (t === 3 || t === 5 || t === 6 || t === 7 || t === 8) { // select menus
      out.push("[select]");
    } else if (t === 11 || t === 12) { // Thumbnail / Media Gallery
      out.push("[image]");
    } else if (t === 13) { // File
      out.push("[file]");
    }
    out.push(...componentTexts(or(get(c, "components"), [])));
    const acc = get(c, "accessory");
    if (isDict(acc)) out.push(...componentTexts([acc]));
  }
  return out;
}

export function displayName(user: unknown): string {
  const name = or(get(user, "global_name"), null) ?? or(get(user, "username"), "?");
  return oneLine(pyStr(name));
}

export function authorLabel(m: unknown): string {
  const a = or(get(m, "author"), {});
  if (truthy(get(m, "webhook_id"))) {
    return `${oneLine(pyStr(or(get(a, "username"), "webhook")))} (webhook)`;
  }
  if (truthy(get(a, "bot"))) return `${displayName(a)} (bot)`;
  const name = displayName(a);
  // The last marker is the real one: a person may call themselves "monitor (webhook)".
  return /\(\s*(?:webhook|bot|user)\s*\)/i.test(name.normalize("NFKC")) ? `${name} (user)` : name;
}

export function replaceMarkup(text: string, m: unknown): string {
  const names = new Map<string, string>();
  for (const u of pyIter(get(m, "mentions"))) {
    if (isDict(u)) names.set(pyStr(get(u, "id")), displayName(u));
  }
  let t = text.replace(/<@!?(\p{Nd}+)>/gu, (_all, id: string) => "@" + (names.get(id) ?? "user"));
  t = t.replace(/<@&\p{Nd}+>/gu, "@role");
  t = t.replace(/<#\p{Nd}+>/gu, "#channel");
  t = t.replace(/<a?(:[\p{L}\p{N}_]+:)\p{Nd}+>/gu, "$1");
  t = t.replace(/<t:(\p{Nd}+)(?::[tTdDfFR])?>/gu, (all, digits: string) => formatUnixSeconds(digits) ?? all);
  return t;
}

export function redact(text: string): string {
  let t = text;
  for (const [pat, repl] of REDACTIONS) t = t.replace(pat, repl);
  return t.replace(LONG_TOKEN, (s) => {
    if (!(/[A-Za-z]/.test(s) && /[0-9]/.test(s))) return s;
    if (HEX_DIGEST.test(s)) return s; // git SHA-1 / SHA-256
    if (s.split(/[-_]/).every((seg) => seg.length < 16)) return s; // long slug with separators
    return KEY;
  });
}

/** Normalise line breaks to \n and remove other control and direction-changing characters. */
export function cleanText(text: string): string {
  return text.replace(LINE_BREAKS, "\n").replace(CONTROL_CHARS, "");
}

export function oneLine(text: string): string {
  return cleanText(text).replaceAll("\n", " ");
}

function bodyParts(m: unknown): unknown[] {
  const parts: unknown[] = [];
  if (truthy(get(m, "content"))) parts.push(pyStr((m as Dict).content));
  for (const e of pyIter(get(m, "embeds"))) {
    for (const k of ["title", "description"]) {
      if (truthy(get(e, k))) parts.push(pyStr((e as Dict)[k]));
    }
    for (const f of pyIter(get(e, "fields"))) {
      parts.push(`${pyStr(getOr(f, "name", ""))}: ${pyStr(getOr(f, "value", ""))}`);
    }
    const footer = get(or(get(e, "footer"), {}), "text");
    if (truthy(footer)) parts.push(pyStr(footer));
  }
  parts.push(...componentTexts(or(get(m, "components"), [])));
  for (const a of pyIter(get(m, "attachments"))) {
    // filename only: the (signed) URL is never printed
    parts.push(`[attachment: ${oneLine(pyStr(getOr(a, "filename", "?")))}]`);
  }
  if (truthy(get(m, "sticker_items"))) parts.push("[sticker]");
  const poll = get(m, "poll");
  if (isDict(poll)) {
    const q = or(get(or(get(poll, "question"), {}), "text"), "");
    parts.push(`[poll: ${pyStr(q)}]`);
  }
  return parts;
}

export function messageText(m: unknown): string {
  const parts = bodyParts(m);
  for (const snap of pyIter(get(m, "message_snapshots"))) { // forwarded messages
    const inner = or(get(or(snap, {}), "message"), {});
    const sub = bodyParts(inner);
    if (sub.length) parts.push("[forwarded] " + pyJoin(sub, "\n"));
  }
  let text = redact(replaceMarkup(cleanText(pyJoin(parts.filter(truthy), "\n")), m));
  if (cpLen(text) > MSG_MAX_CHARS) text = cpSlice(text, MSG_MAX_CHARS) + "…(truncated)";
  return text;
}

export interface MessageRecord {
  time: string;
  author: string;
  text: string;
  author_id?: string;
  images?: string[];
}

export function toRecords(messages: unknown[], authorIds = false): MessageRecord[] {
  const recs: MessageRecord[] = [];
  for (const m of messages) {
    const ts = parseTs(getOr(m, "timestamp", ""));
    const r: MessageRecord = { time: localIsoSeconds(ts), author: redact(authorLabel(m)), text: messageText(m) };
    if (authorIds) {
      // Display names can change, so member matching uses IDs (only with --author-ids)
      const aid = pyStr(or(get(or(get(m, "author"), {}), "id"), ""));
      r.author_id = asciiDigits(aid) ? aid : "";
    }
    recs.push(r);
  }
  return recs;
}

/** Drop the oldest records once the size budget is exceeded. Returns [kept, omittedCount]. */
export function applyBudget(recs: MessageRecord[], maxChars: number = TOTAL_MAX_CHARS): [MessageRecord[], number] {
  const kept: MessageRecord[] = [];
  let total = 0;
  for (let i = recs.length - 1; i >= 0; i--) {
    const r = recs[i] as MessageRecord;
    // + 2 per further line: they are printed indented
    const size = cpLen(r.text) + 2 * (r.text.split("\n").length - 1) + cpLen(r.author) + 24;
    if (kept.length && total + size > maxChars) break;
    kept.push(r);
    total += size;
  }
  kept.reverse();
  return [kept, recs.length - kept.length];
}
