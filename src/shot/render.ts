/** A message payload → one self-contained HTML page that looks roughly like Discord. */

import { IS_COMPONENTS_V2, hasFlag } from '../bot/components.js';
import { DISCORD_LIMITS as L, splitForDiscord } from '../bot/text.js';
import { escapeHtml as esc, inlineMarkdownToHtml, markdownToHtml, type MarkdownOptions } from './markdown.js';
import { CSS } from './style.js';

type Json = Record<string, unknown>;

/**
 * What is about to be sent: the text, or the payload you would give to discord.js, the REST API or a webhook
 * (`content`, `embeds`, `components`, `flags`, `files`). Builders are fine: anything with `toJSON()` works.
 */
export type ShotMessage = string | object;

export interface RenderOptions extends MarkdownOptions {
  /** Shown as the sender. Default "Bot". */
  name?: string;
  /** Shown next to the name, as it is. Default "Today at 12:00". */
  time?: string;
  /** Default "dark". */
  theme?: 'dark' | 'light';
  /** Split text longer than a message can be, as `splitForDiscord(text, { fences: true })` does. Default false. */
  split?: boolean;
  /**
   * Images by file name, for `attachment://name` (a `data:` URL each). Images not used by an embed or a component
   * are drawn as attachments of the last message. Any other image is drawn as a box with its name.
   */
  images?: Readonly<Record<string, string>>;
}

export interface MessageInfo {
  /** Length of `content` as Discord counts it. */
  characters: number;
  /** Total length of the Text Displays (Components V2). */
  componentCharacters: number;
}

export interface Rendered {
  html: string;
  messages: MessageInfo[];
  /** Common reasons Discord would refuse the message (lengths, counts, a missing flag), and parts that are not drawn. */
  problems: string[];
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
/** The API's snake_case, or discord.js's camelCase. */
const either = (o: Json, a: string, b: string): unknown => o[a] ?? o[b];

/** Resolve builders (toJSON) without touching the bytes of files. */
function plain(message: ShotMessage): Json {
  if (typeof message === 'string') return { content: message };
  const m = message as Json;
  const flags = m['flags'];
  const files = Array.isArray(m['files']) ? m['files'] : [];
  const picked = { content: m['content'], embeds: m['embeds'], components: m['components'], attachments: m['attachments'] };
  const json = JSON.parse(JSON.stringify(picked, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))) as Json;
  const v2 = hasFlag(flags, IS_COMPONENTS_V2) || flags === 'IsComponentsV2'
    || (Array.isArray(flags) && flags.some(f => f === 'IsComponentsV2' || hasFlag(f, IS_COMPONENTS_V2)));
  json['v2'] = v2;
  json['fileNames'] = files.map(fileName);
  for (const key of ['poll', 'sticker_ids', 'stickers']) if (m[key] !== undefined) json[key] = true;
  return json;
}

/** The name discord.js gives a file: its `name`, else the end of its path, else "file.jpg". */
function fileName(file: unknown): string {
  if (typeof file === 'string') return baseName(file);
  if (!isObject(file)) return 'file.jpg';
  return str(file['name']) || (typeof file['attachment'] === 'string' ? baseName(file['attachment']) : 'file.jpg');
}

/** The last part of a path or URL, without the query (which may hold a signature). */
function baseName(url: string): string {
  const path = url.replace(/[?#].*$/s, '').replace(/[\\/]+$/, '');
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  try {
    return decodeURIComponent(name) || 'image';
  } catch {
    return name || 'image';
  }
}

const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/;

const COMPONENT = {
  row: 1, button: 2, select: 3, userSelect: 5, roleSelect: 6, mentionableSelect: 7, channelSelect: 8,
  section: 9, text: 10, thumbnail: 11, gallery: 12, file: 13, separator: 14, container: 17,
} as const;
const SELECTS: ReadonlySet<unknown> = new Set([3, 5, 6, 7, 8]);
const BUTTONS: Record<number, string> = { 1: 'primary', 2: 'secondary', 3: 'success', 4: 'danger', 5: 'link', 6: 'premium' };

class Page {
  readonly problems = new Set<string>();
  /** Files the message being drawn refers to. */
  used = new Set<string>();
  constructor(readonly o: RenderOptions) {}

  image(url: unknown, cls: string, alt?: unknown): string {
    const u = str(url);
    const name = u.startsWith('attachment://') ? u.slice('attachment://'.length) : '';
    if (name) this.used.add(name);
    const data = name && this.o.images && Object.hasOwn(this.o.images, name) ? this.o.images[name]! : u;
    if (DATA_IMAGE.test(data)) return `<img class="${cls}" src="${data}" alt="${esc(alt)}">`;
    return `<span class="${cls} placeholder">${esc(u.startsWith('data:') ? 'image' : baseName(name || u))}</span>`;
  }

  emoji(e: unknown): string {
    if (typeof e === 'string') return inlineMarkdownToHtml(e);
    if (!isObject(e)) return '';
    return e['id'] ? `<span class="emoji-name">:${esc(e['name'])}:</span>` : esc(e['name']);
  }

  color(v: unknown): string {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff ? `#${v.toString(16).padStart(6, '0')}` : '';
  }

  embed(e: Json): string {
    const md = (v: unknown): string => markdownToHtml(str(v), this.o);
    const line = (v: unknown): string => inlineMarkdownToHtml(str(v), this.o);
    const author = isObject(e['author']) ? e['author'] : null;
    const footer = isObject(e['footer']) ? e['footer'] : null;
    const url = (v: unknown): unknown => (isObject(v) ? v['url'] : typeof v === 'string' ? v : undefined);
    const icon = (o: Json): string => {
      const u = either(o, 'icon_url', 'iconURL');
      return u ? this.image(u, 'icon') : '';
    };
    const fields = objects(e['fields']);
    let grid = '';
    for (let i = 0; i < fields.length;) {
      // Up to three inline fields share a row.
      let n = 1;
      if (fields[i]!['inline']) while (n < 3 && fields[i + n]?.['inline']) n++;
      const row = fields.slice(i, i + n);
      grid += `<div class="fields">${row.map(f => `<div><h4>${line(f['name'])}</h4>${md(f['value'])}</div>`).join('')}</div>`;
      i += n;
    }
    const stamp = e['timestamp'] ? new Date(e['timestamp'] as string) : null;
    const date = stamp && !Number.isNaN(stamp.getTime())
      ? new Intl.DateTimeFormat(this.o.locale ?? 'en-US', { dateStyle: 'short', timeStyle: 'short', timeZone: this.o.timeZone }).format(stamp)
      : '';
    const foot = [footer ? esc(footer['text']) : '', esc(date)].filter(Boolean).join(' • ');
    const thumbnail = url(e['thumbnail']);
    const image = url(e['image']);
    const color = this.color(e['color']);
    return `<article class="embed"${color ? ` style="--accent:${color}"` : ''}><div class="embed-body">`
      + (author ? `<p class="author">${icon(author)}${esc(author['name'])}</p>` : '')
      + (e['title'] ? `<h3 class="title">${e['url'] ? `<a>${line(e['title'])}</a>` : line(e['title'])}</h3>` : '')
      + (e['description'] ? `<div class="description">${md(e['description'])}</div>` : '')
      + `${grid}</div>${thumbnail ? this.image(thumbnail, 'embed-thumbnail') : ''}`
      + (image ? this.image(image, 'embed-image') : '')
      + (foot ? `<footer>${footer ? icon(footer) : ''}${foot}</footer>` : '')
      + '</article>';
  }

  children(v: unknown): string {
    return objects(v).map(c => this.component(c)).join('');
  }

  component(c: Json): string {
    const off = c['disabled'] ? ' disabled' : '';
    switch (c['type']) {
      case COMPONENT.row:
        return `<div class="row">${this.children(c['components'])}</div>`;
      case COMPONENT.button: {
        const style = BUTTONS[c['style'] as number];
        const label = c['label'] ?? (style === 'premium' ? 'Premium' : '');
        return `<button class="${style ?? 'secondary'}"${off}>${this.emoji(c['emoji'])}${label ? `<span>${esc(label)}</span>` : ''}${style === 'link' ? '<i class="out">↗</i>' : ''}</button>`;
      }
      case COMPONENT.section:
        return `<div class="section"><div>${this.children(c['components'])}</div>${isObject(c['accessory']) ? this.component(c['accessory']) : ''}</div>`;
      case COMPONENT.text:
        return `<div class="text">${markdownToHtml(str(c['content']), this.o)}</div>`;
      case COMPONENT.thumbnail:
        return this.media(c['media'], 'thumbnail', c);
      case COMPONENT.gallery: {
        const items = objects(c['items']);
        return `<div class="gallery n${Math.min(items.length, 4)}">${items.map(i => this.media(i['media'], 'tile', i)).join('')}</div>`;
      }
      case COMPONENT.file: {
        const u = isObject(c['file']) ? str(c['file']['url']) : '';
        this.used.add(u.replace('attachment://', ''));
        return `<p class="file">📄 ${esc(baseName(u))}</p>`;
      }
      case COMPONENT.separator:
        return `<hr class="${c['spacing'] === 2 ? 'large' : ''}${c['divider'] === false ? ' blank' : ''}">`;
      case COMPONENT.container: {
        const color = this.color(either(c, 'accent_color', 'accentColor'));
        return `<section class="container${c['spoiler'] ? ' hidden' : ''}"${color ? ` style="--accent:${color}"` : ''}>${this.children(c['components'])}</section>`;
      }
    }
    if (SELECTS.has(c['type'])) {
      const chosen = objects(c['options']).filter(x => x['default']);
      const label = chosen.length ? chosen.map(x => `${this.emoji(x['emoji'])} ${esc(x['label'])}`).join(', ') : esc(c['placeholder'] ?? 'Make a selection');
      return `<div class="select${chosen.length ? ' chosen' : ''}${off}"><span>${label}</span><i>⌄</i></div>`;
    }
    this.problems.add(`component type ${str(c['type']) || '(none)'} is not drawn`);
    return `<p class="file">[component type ${esc(c['type'])}]</p>`;
  }

  media(media: unknown, cls: string, item: Json): string {
    return `<span class="media${item['spoiler'] ? ' hidden' : ''}">${this.image(isObject(media) ? media['url'] : media, cls, item['description'])}</span>`;
  }
}

/** Every component, however deep, with accessories. */
function* walk(components: unknown): Generator<Json> {
  for (const c of objects(components)) {
    yield c;
    yield* walk(c['components']);
    if (isObject(c['accessory'])) yield* walk([c['accessory']]);
  }
}

const EMBED = { total: 6000, count: 10, title: 256, author: 256, footer: 2048, fields: 25, fieldName: 256, fieldValue: 1024 } as const;
const V2_COMPONENTS = 40;

function check(m: Json, info: MessageInfo, all: Json[], report: (problem: string) => void): void {
  const length = (what: string, v: unknown, max: number): number => {
    const n = str(v).length;
    if (n > max) report(`${what} is ${n} characters (at most ${max})`);
    return n;
  };
  const count = (what: string, n: number, max: number): void => {
    if (n > max) report(`${n} ${what} (at most ${max})`);
  };
  length('content', m['content'], L.content);
  const embeds = objects(m['embeds']);
  count('embeds', embeds.length, EMBED.count);
  let total = 0;
  for (const e of embeds) {
    total += length('an embed title', e['title'], EMBED.title);
    total += length('an embed description', e['description'], L.embedDescription);
    if (isObject(e['footer'])) total += length('an embed footer', e['footer']['text'], EMBED.footer);
    if (isObject(e['author'])) total += length('an embed author', e['author']['name'], EMBED.author);
    const fields = objects(e['fields']);
    count('fields in one embed', fields.length, EMBED.fields);
    for (const f of fields) {
      if (!str(f['name']).trim() || !str(f['value']).trim()) report('an embed field has no name or no value');
      total += length('a field name', f['name'], EMBED.fieldName);
      total += length('a field value', f['value'], EMBED.fieldValue);
    }
  }
  if (total > EMBED.total) report(`the embeds hold ${total} characters (at most ${EMBED.total})`);
  const ids = new Set<string>();
  for (const c of all) {
    const id = str(either(c, 'custom_id', 'customId'));
    if (id && ids.has(id)) report(`two components have the custom ID ${id}`);
    ids.add(id);
    length('a custom ID', id, L.customId);
    if (c['type'] === COMPONENT.button) length('a button label', c['label'], L.buttonLabel);
    if (c['type'] === COMPONENT.gallery) count('items in one gallery', objects(c['items']).length, L.galleryItems);
    if (c['type'] === COMPONENT.section && !isObject(c['accessory'])) report('a section has no accessory (a button or a thumbnail)');
    if (c['type'] === COMPONENT.row) {
      const inside = objects(c['components']);
      count('buttons in one row', inside.length, L.buttonsPerRow);
      if (inside.length === 0) report('an action row is empty');
      if (inside.length > 1 && inside.some(x => SELECTS.has(x['type']))) report('a select menu needs a row of its own');
    }
    if (SELECTS.has(c['type'])) {
      length('a select placeholder', c['placeholder'], L.selectPlaceholder);
      count('options in one select menu', objects(c['options']).length, L.selectOptions);
      if (c['type'] === COMPONENT.select && objects(c['options']).length === 0) report('a select menu has no options');
      for (const o of objects(c['options'])) length('an option label', o['label'], L.selectOptionLabel);
    }
  }
  const top = objects(m['components']);
  if (m['v2']) {
    if (m['content'] || embeds.length) report('a Components V2 message cannot have content or embeds');
    count('components', all.length, V2_COMPONENTS);
    if (info.componentCharacters > L.v2TextTotal) report(`the text displays hold ${info.componentCharacters} characters (at most ${L.v2TextTotal})`);
  } else if (top.some(c => c['type'] !== COMPONENT.row)) {
    report('components other than action rows need the IsComponentsV2 flag (1 << 15)');
  } else count('action rows', top.length, L.actionRows);
  if (m['poll'] || m['sticker_ids'] || m['stickers']) report('polls and stickers are not drawn');
}

/** Render one message, or several sent in a row by the same bot, as an HTML page. Loads nothing from anywhere. */
export function renderMessages(input: ShotMessage | ShotMessage[], opts: RenderOptions = {}): Rendered {
  const page = new Page(opts);
  const messages: Json[] = [];
  for (const m of (Array.isArray(input) ? input : [input]).map(plain)) {
    const content = str(m['content']);
    if (!opts.split || content.length <= L.content) messages.push(m);
    else {
      const pieces = splitForDiscord(content, { fences: true });
      // Embeds, buttons and files go with the last piece.
      pieces.forEach((piece, i) => messages.push(i < pieces.length - 1 ? { content: piece } : { ...m, content: piece }));
    }
  }
  const infos: MessageInfo[] = [];
  const namesOf = (m: Json): string[] => [...(Array.isArray(m['fileNames']) ? m['fileNames'] as string[] : []),
    ...objects(m['attachments']).map(a => str(either(a, 'filename', 'name'))).filter(Boolean)];
  // Images given but not listed by any message belong to the last one, unless a message refers to them.
  const loose = new Set(Object.keys(opts.images ?? {}));
  for (const n of messages.flatMap(namesOf)) loose.delete(n);
  const bodies = messages.map((m, i) => {
    page.used = new Set();
    const all = [...walk(m['components'])];
    const info: MessageInfo = {
      characters: str(m['content']).length,
      componentCharacters: all.reduce((n, c) => n + (c['type'] === COMPONENT.text ? str(c['content']).length : 0), 0),
    };
    infos.push(info);
    const where = messages.length > 1 ? `message ${i + 1}: ` : '';
    check(m, info, all, p => page.problems.add(where + p));
    let html = '';
    if (str(m['content']).trim()) html += `<div class="content">${markdownToHtml(str(m['content']), opts)}</div>`;
    html += objects(m['embeds']).map(e => page.embed(e)).join('');
    const components = page.children(m['components']);
    for (const n of page.used) loose.delete(n);
    const names = new Set([...namesOf(m), ...(i === messages.length - 1 ? loose : [])]);
    // Discord shows attachments above embeds and components; a V2 message shows only those it refers to.
    const unused = [...names].filter(n => !page.used.has(n));
    if (m['v2']) {
      html += components;
      for (const n of unused) page.problems.add(`${where}no component refers to the file ${n}, so it will not be shown`);
    } else {
      const files = unused.map(n => (/\.(?:png|jpe?g|gif|webp|avif)$/i.test(n)
        ? page.image(`attachment://${n}`, 'attachment') : `<p class="file">📄 ${esc(n)}</p>`)).join('');
      html = html.replace(/(?=<article class="embed")|$/, () => files) + components;
    }
    if (!html && !m['poll'] && !m['sticker_ids'] && !m['stickers']) page.problems.add(`${where}the message is empty`);
    return html;
  });
  const name = opts.name ?? 'Bot';
  const initial = [...name.trim()][0] ?? '?';
  const html = `<!DOCTYPE html>
<html lang="${esc(opts.locale ?? 'en-US')}" class="${opts.theme === 'light' ? 'light' : 'dark'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(name)}</title><style>${CSS}</style></head><body><main>
<div class="avatar">${esc(initial)}</div>
<header><b>${esc(name)}</b><span class="badge">APP</span><time>${esc(opts.time ?? 'Today at 12:00')}</time></header>
${bodies.map(b => `<div class="message">${b}</div>`).join('\n')}
</main></body></html>`;
  return { html, messages: infos, problems: [...page.problems] };
}
