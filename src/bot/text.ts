/** Text helpers: Discord's limits, clipping and splitting long text. */

/** Limits enforced by Discord (characters unless noted). */
export const DISCORD_LIMITS = {
  content: 2000,
  embedDescription: 4096,
  buttonLabel: 80,
  buttonsPerRow: 5,
  actionRows: 5,
  customId: 100,
  selectOptions: 25,
  selectOptionLabel: 100,
  selectOptionValue: 100,
  selectOptionDescription: 100,
  selectPlaceholder: 150,
  modalTitle: 45,
  textInputLabel: 45,
  textInputValue: 4000,
  threadName: 100,
  mediaDescription: 1024,
  galleryItems: 10,
  forumTags: 5,
  /** Total characters of Text Displays in one Components V2 message. */
  v2TextTotal: 4000,
} as const;

/** Discord's hard limit is 2000 characters; stay a little below it. */
export const DISCORD_CHUNK = 1900;

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/** Where to cut `s` so that the first part is at most `max` UTF-16 units and no surrogate pair is split. */
function safeCut(s: string, max: number): number {
  if (max <= 0) return 0;
  return isHighSurrogate(s.charCodeAt(max - 1)) ? max - 1 : max;
}

export interface ClipOptions {
  /** Appended when the text was shortened. Default "…". Use "" for none. */
  ellipsis?: string;
}

/**
 * Shorten `text` to at most `max` characters (UTF-16 units, as Discord counts),
 * ending with an ellipsis when it was cut. Never splits an emoji's surrogate pair.
 */
export function clip(text: string, max: number, opts: ClipOptions = {}): string {
  if (!Number.isInteger(max) || max < 0) throw new RangeError('max must be a non-negative integer');
  if (text.length <= max) return text;
  const ellipsis = (opts.ellipsis ?? '…').slice(0, max);
  return text.slice(0, safeCut(text, max - ellipsis.length)) + ellipsis;
}

export interface SplitOptions {
  /** Maximum characters per piece. Default 1900. */
  limit?: number;
  /** Close a ``` code block at the end of a piece and reopen it (same language) in the next. Default false. */
  fences?: boolean;
  /** When a single line is too long, cut it at a space if there is one in the last half. Default false. */
  wordBreak?: boolean;
}

/** Cut an overlong line into pieces of at most `limit`. */
function cutLine(line: string, limit: number, wordBreak: boolean, fences: boolean): string[] {
  const out: string[] = [];
  let rest = line;
  while (rest.length > limit) {
    // A limit of 1 cannot hold an emoji (2 units): go over it rather than never end.
    let cut = safeCut(rest, limit) || 2;
    if (wordBreak) {
      const space = rest.lastIndexOf(' ', cut - 1);
      if (space >= Math.floor(limit / 2)) cut = space + 1;
    }
    if (fences) {
      // Keep ``` and the language after it in one piece: move both to the next one.
      const m = /(?:`{3,}[\w+\-.#]{0,15}|`+)$/.exec(rest.slice(0, cut));
      if (m && m.index > 0 && /[`\w+\-.#]/.test(rest[cut]!)) cut = m.index;
    }
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

function splitPlain(text: string, limit: number, wordBreak: boolean, fences = false): string[] {
  const chunks: string[] = [];
  let current = '';
  let has = false; // current holds at least one line (it may be the empty string)
  for (const rawLine of text.split('\n')) {
    const pieces = rawLine.length > limit ? cutLine(rawLine, limit, wordBreak, fences) : [rawLine];
    for (const line of pieces) {
      if (!has) {
        current = line;
        has = true;
      } else if (current.length + 1 + line.length <= limit) {
        current += '\n' + line;
      } else {
        chunks.push(current);
        current = line;
      }
    }
  }
  chunks.push(current);
  // Discord refuses empty or blank messages: drop blank pieces (keep one piece for blank input).
  const nonBlank = chunks.filter(c => c.trim() !== '');
  return nonBlank.length > 0 ? nonBlank : [text.slice(0, safeCut(text, limit))];
}

/** Three or more backticks, anywhere: Discord opens and closes code blocks in the middle of a line too. */
const FENCE = /`{3,}/g;
/** The rest of an opening line when it is only a language name. */
const LANGUAGE = /^([\w+\-.#]{1,15})[ \t\r]*(?:\n|$)/;

/**
 * The text's fences in order, each with the language after it ('' for none). An unpaired last one inside a line
 * is left out: it is shown as it is, not as a code block.
 */
function fencesOf(text: string): string[] {
  const all = [...text.matchAll(FENCE)];
  const last = all[all.length - 1];
  if (last && all.length % 2 === 1) {
    const lineStart = text.lastIndexOf('\n', last.index) + 1;
    if (text.slice(lineStart, last.index).trim() !== '') all.pop();
  }
  return all.map(m => LANGUAGE.exec(text.slice(m.index + m[0].length, m.index + m[0].length + 32))?.[1] ?? '');
}

/** Close the code block left open at the end of each piece and reopen it in the next. */
function balanceFences(pieces: string[], fences: string[]): string[] {
  const out: string[] = [];
  let open: string | null = null; // language of the code block the previous piece left open
  let seen = 0;
  let moved = ''; // code sent on to the next piece with its opening fence
  pieces.forEach((piece, i) => {
    const wasOpen = open;
    let lang: string | null = open;
    let from = 0;
    let to = piece.length;
    const carried = moved;
    moved = '';
    for (const m of [...piece.matchAll(FENCE)].slice(0, fences.length - seen)) {
      const name = fences[seen++]!;
      const end = m.index + m[0].length;
      if (lang !== null) {
        lang = null;
        // The block ends right here: it was closed in the previous piece already.
        if (wasOpen !== null && from === 0 && carried === '' && piece.slice(0, m.index).trim() === '') from = end;
        continue;
      }
      lang = name;
      // Nothing after the opening line: the block starts in the next piece.
      // The same when one word follows that is not a language but would look like one at the end of a piece.
      const rest = piece.slice(end + lang.length);
      if (i < pieces.length - 1 && (rest.trim() === '' || (lang === '' && rest.length <= 15 && !rest.includes('\n') && LANGUAGE.test(rest)))) {
        to = m.index;
        moved = rest.trim() === '' ? '' : rest;
      }
    }
    let body = (from === 0 ? carried : '') + piece.slice(from, to);
    if (from > 0) body = body.replace(/^[ \t]*\n/, '');
    if (to < piece.length) body = body.replace(/\n$/, '');
    if (wasOpen !== null && from === 0) body = '```' + wasOpen + '\n' + body;
    if (lang !== null && to === piece.length) body += '\n```';
    open = lang;
    if (body.trim() !== '') out.push(body);
  });
  return out;
}

/**
 * Split text into pieces of at most `limit` characters, at line breaks where possible.
 * A line longer than the limit is cut inside the line (never inside a surrogate pair).
 * Always returns at least one piece.
 *
 * `splitForDiscord(text)`, `splitForDiscord(text, 1000)` or `splitForDiscord(text, { fences: true })`.
 */
export function splitForDiscord(text: string, opts: number | SplitOptions = {}): string[] {
  const o: SplitOptions = typeof opts === 'number' ? { limit: opts } : opts;
  const limit = o.limit ?? DISCORD_CHUNK;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  if (!o.fences) return splitPlain(text, limit, o.wordBreak ?? false);

  // Reserve room for "```" + language (up to 15) + "\n" at the start and "\n```" at the end of a piece.
  const reserve = 3 + 15 + 1 + 4;
  if (limit <= reserve + 10) return splitPlain(text, limit, o.wordBreak ?? false);
  const pieces = splitPlain(text, limit - reserve, o.wordBreak ?? false, true);
  const out = balanceFences(pieces, fencesOf(text));
  return out.length > 0 ? out : pieces.slice(0, 1);
}
