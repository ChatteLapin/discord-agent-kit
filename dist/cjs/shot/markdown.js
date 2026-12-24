"use strict";
/** Discord's flavour of Markdown → HTML. Everything that is not markup is escaped. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeHtml = escapeHtml;
exports.formatTimestamp = formatTimestamp;
exports.markdownToHtml = markdownToHtml;
exports.inlineMarkdownToHtml = inlineMarkdownToHtml;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);
}
const MAX_DEPTH = 12;
/** Text of a `<t:seconds:style>` timestamp, or null when the date is out of range. */
function formatTimestamp(seconds, style, o = {}) {
    const date = new Date(seconds * 1000);
    if (Number.isNaN(date.getTime()))
        return null;
    const locale = o.locale ?? 'en-US';
    if (style === 'R') {
        const diff = seconds - (o.now ?? new Date()).getTime() / 1000;
        const units = [
            ['year', 31_536_000], ['month', 2_592_000], ['day', 86_400], ['hour', 3600], ['minute', 60],
        ];
        const [unit, size] = units.find(([, s]) => Math.abs(diff) >= s) ?? ['second', 1];
        return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(diff / size), unit);
    }
    const styles = {
        t: { timeStyle: 'short' },
        T: { timeStyle: 'medium' },
        d: { dateStyle: 'short' },
        D: { dateStyle: 'long' },
        f: { dateStyle: 'long', timeStyle: 'short' },
        F: { dateStyle: 'full', timeStyle: 'short' },
    };
    return new Intl.DateTimeFormat(locale, { ...(styles[style] ?? styles['f']), timeZone: o.timeZone }).format(date);
}
const pill = (label) => `<span class="mention">${escapeHtml(label)}</span>`;
/** Things written as `<…>`: mentions, channels, commands, custom emoji, timestamps and links without a preview. */
function angle(s, o) {
    let m = /^<(@[!&]?|#)(\d{1,20})>/.exec(s);
    if (m)
        return [pill(`${m[1][0]}${o.names?.[m[2]] ?? m[2]}`), m[0].length];
    m = /^<(\/[^:<>\n]{1,100}):\d{1,20}>/.exec(s);
    if (m)
        return [pill(m[1]), m[0].length];
    m = /^<a?(:\w{1,32}:)\d{1,20}>/.exec(s);
    if (m)
        return [`<span class="emoji-name">${m[1]}</span>`, m[0].length];
    m = /^<t:(-?\d{1,13})(?::([tTdDfFR]))?>/.exec(s);
    if (m) {
        const text = formatTimestamp(Number(m[1]), m[2] ?? 'f', o);
        return text === null ? null : [`<time class="stamp">${escapeHtml(text)}</time>`, m[0].length];
    }
    m = /^<(https?:\/\/[^\s<>]+)>/.exec(s);
    if (m && !o.inLink)
        return [`<a>${escapeHtml(m[1])}</a>`, m[0].length];
    return null;
}
/** A bare URL, without the punctuation that ends the sentence around it. */
function bareUrl(s) {
    let url = /^https?:\/\/[^\s<]+/.exec(s)?.[0];
    if (!url)
        return null;
    for (;;) {
        const last = url[url.length - 1];
        const unbalanced = last === ')' && url.split(')').length > url.split('(').length;
        if (!unbalanced && !/[.,:;"'\]]/.test(last))
            break;
        url = url.slice(0, -1);
    }
    return /^https?:\/\/./.test(url) ? url : null;
}
const SPANS = [
    ['||', /^\|\|([\s\S]+?)\|\|/, '<span class="spoiler">', '</span>'],
    ['**', /^\*\*((?:\\[\s\S]|[^\\])+?)\*\*(?!\*)/, '<strong>', '</strong>'],
    ['__', /^__((?:\\[\s\S]|[^\\])+?)__(?!_)/, '<u>', '</u>'],
    ['~~', /^~~([\s\S]+?)~~(?!_)/, '<s>', '</s>'],
    ['*', /^\*(?=\S)((?:\*\*|\\[\s\S]|\s+(?:\\[\s\S]|[^\s*\\]|\*\*)|[^\s*\\])+?)\*(?!\*)/, '<em>', '</em>'],
    // As in Discord, "_" closes only at the end of a word, so snake_case_names stay as they are.
    ['_', /^_((?:__|\\[\s\S]|[^\\_])+?)_\b/, '<em>', '</em>'],
];
const LINK = /^\[((?:\\.|[^[\]\\])+)\]\(\s*(?:<(https?:\/\/[^<>\s]+)>|(https?:\/\/[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*))(?:\s+"[^"\n]*")?\s*\)/;
function inline(text, o) {
    if (o.depth > MAX_DEPTH)
        return escapeHtml(text);
    const deeper = { ...o, depth: o.depth + 1 };
    let out = '';
    let i = 0;
    scan: while (i < text.length) {
        const c = text[i];
        if (!/[\\`<[|*_~@h]/.test(c)) {
            out += escapeHtml(c);
            i++;
            continue;
        }
        const s = text.slice(i);
        if (c === '\\' && /^\\[^0-9A-Za-z\s]/.test(s)) {
            out += escapeHtml(s[1]);
            i += 2;
            continue;
        }
        if (c === '`') {
            const m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(s);
            if (m) {
                out += `<code>${escapeHtml(m[2].replace(/^ (?=`)|(?<=`) $/g, ''))}</code>`;
                i += m[0].length;
                continue;
            }
            const run = /^`+/.exec(s)[0];
            out += run;
            i += run.length;
            continue;
        }
        if (c === '<') {
            const a = angle(s, o);
            if (a) {
                out += a[0];
                i += a[1];
                continue;
            }
        }
        if (c === '[' && !o.inLink) {
            const m = LINK.exec(s);
            if (m) {
                out += `<a>${inline(m[1], { ...deeper, inLink: true })}</a>`;
                i += m[0].length;
                continue;
            }
        }
        if (c === 'h' && !o.inLink) {
            const url = bareUrl(s);
            if (url) {
                out += `<a>${escapeHtml(url)}</a>`;
                i += url.length;
                continue;
            }
        }
        if (c === '@') {
            const m = /^@(?:everyone|here)\b/.exec(s);
            if (m) {
                out += pill(m[0]);
                i += m[0].length;
                continue;
            }
        }
        for (const [start, pattern, open, close] of SPANS) {
            const m = s.startsWith(start) ? pattern.exec(s) : null;
            if (!m)
                continue;
            out += open + inline(m[1], deeper) + close;
            i += m[0].length;
            continue scan;
        }
        out += escapeHtml(c);
        i++;
    }
    return out;
}
const LIST_ITEM = /^( *)([-*]|\d{1,9}\.) +(\S.*)$/;
function list(items, o) {
    const first = items[0];
    let body = '';
    for (let i = 0; i < items.length;) {
        let end = i + 1;
        while (end < items.length && items[end].indent > first.indent)
            end++;
        const nested = items.slice(i + 1, end);
        body += `<li>${inline(items[i].text, o)}${nested.length ? list(nested, o) : ''}</li>`;
        i = end;
    }
    return first.number === null ? `<ul>${body}</ul>` : `<ol start="${first.number}">${body}</ol>`;
}
/** The first code block that opens in `line` and is closed later in `text` (which starts with `line`). */
function codeBlockIn(text, line) {
    for (let at = line.indexOf('```'); at !== -1; at = line.indexOf('```', at + 1)) {
        if (line[at - 1] === '\\')
            continue;
        const language = /^[\w+\-.#]{1,30}\n/.exec(text.slice(at + 3, at + 34));
        let start = at + 3 + (language?.[0].length ?? 0);
        while (text[start] === '\n')
            start++;
        const end = text.indexOf('```', start + 1);
        if (end === -1)
            return null;
        return { index: at, length: end + 3 - at, code: text.slice(start, end).replace(/\n+$/, '') };
    }
    return null;
}
function blocks(source, o, inQuote) {
    let out = '';
    let rest = source;
    let plain = [];
    let items = [];
    const flush = () => {
        if (plain.length) {
            const t = plain.join('\n');
            // The browser drops the last line break of a block, so an empty last line needs one more.
            out += `<p>${inline(t, o)}${plain[plain.length - 1] === '' ? '\n' : ''}</p>`;
            plain = [];
        }
        // Items outdented below the first one start a list of their own.
        while (items.length) {
            let end = 1;
            while (end < items.length && items[end].indent >= items[0].indent)
                end++;
            out += list(items.splice(0, end), o);
        }
    };
    while (rest !== '') {
        if (!inQuote && rest.startsWith('>>> ')) {
            flush();
            return `${out}<blockquote>${blocks(rest.slice(4), o, true)}</blockquote>`;
        }
        if (!inQuote && rest.startsWith('> ')) {
            const quoted = /^(?:> [^\n]*(?:\n|$))+/.exec(rest)[0];
            flush();
            out += `<blockquote>${blocks(quoted.replace(/\n$/, '').replace(/^> /gm, ''), o, true)}</blockquote>`;
            rest = rest.slice(quoted.length);
            continue;
        }
        const newline = rest.indexOf('\n');
        const line = newline === -1 ? rest : rest.slice(0, newline);
        const block = codeBlockIn(rest, line);
        if (block) {
            if (block.index > 0)
                plain.push(line.slice(0, block.index));
            flush();
            out += `<pre><code>${escapeHtml(block.code)}</code></pre>`;
            rest = rest.slice(block.index + block.length).replace(/^\n/, '');
            continue;
        }
        rest = newline === -1 ? '' : rest.slice(newline + 1);
        const heading = /^(#{1,3}|-#) +(\S.*)$/.exec(line);
        if (heading) {
            flush();
            const tag = heading[1] === '-#' ? 'small' : `h${heading[1].length}`;
            out += `<${tag}>${inline(heading[2], o)}</${tag}>`;
            continue;
        }
        const item = LIST_ITEM.exec(line);
        if (item) {
            if (plain.length)
                flush();
            items.push({ indent: item[1].length, number: /\d/.test(item[2]) ? parseInt(item[2], 10) : null, text: item[3] });
            continue;
        }
        if (items.length && /^ {2,}\S/.test(line)) {
            items[items.length - 1].text += '\n' + line.trimStart();
            continue;
        }
        if (items.length)
            flush();
        plain.push(line);
    }
    flush();
    return out;
}
/** Only emoji (at most 30): Discord draws them large. */
const ONLY_EMOJI = /^(?:\s*(?:<a?:\w{1,32}:\d{1,20}>|\p{Regional_Indicator}{2}|[\d#*]\ufe0f?\u20e3|\p{Extended_Pictographic}[\ufe0f\p{Emoji_Modifier}]*(?:\u200d\p{Extended_Pictographic}[\ufe0f\p{Emoji_Modifier}]*)*)){1,30}\s*$/u;
/** Far beyond any message. Longer text is shown as it is: looking for unclosed markup would take too long. */
const MAX_MARKDOWN = 50_000;
/** A message's Markdown as HTML. */
function markdownToHtml(text, opts = {}) {
    const t = text.replace(/\r\n?/g, '\n').trim();
    if (t.length > MAX_MARKDOWN)
        return `<p>${escapeHtml(t)}</p>`;
    const html = blocks(t, { ...opts, depth: 0 }, false);
    return ONLY_EMOJI.test(t) ? `<div class="jumbo">${html}</div>` : html;
}
/** One line of Markdown (an embed's title or a field's name): no headings, lists or quotes. */
function inlineMarkdownToHtml(text, opts = {}) {
    const t = text.replace(/\r\n?/g, '\n').trim();
    return t.length > MAX_MARKDOWN ? escapeHtml(t) : inline(t, { ...opts, depth: 0 });
}
