// Reading channels, threads and messages from Discord (after the allowlist checks).

import { EXIT_CONFIG, PAGE_SIZE, ReadError, THREAD_TYPES } from "./constants.js";
import { type HttpGet, apiGet, type Sleep } from "./http.js";
import { type Dict, get, getOr, isDict, or, pyIter, pyQuote, pyStr, truthy } from "./py.js";
import { oneLine, redact } from "./text.js";
import { localIsoSeconds, parseTs, snowflakeTime } from "./time.js";

/** Check that the channel belongs to the configured guild before anything is read. */
export async function checkGuild(channelId: string, guildId: string, token: string, http: HttpGet,
  sleep: Sleep): Promise<Dict> {
  const ch = await apiGet(`/channels/${channelId}`, token, http, sleep);
  if (!isDict(ch) || pyStr(get(ch, "guild_id")) !== guildId) {
    throw new ReadError(EXIT_CONFIG,
      "the channel does not belong to the server listed in the config; stopping without reading");
  }
  return ch;
}

/** Check that the thread lives under the allowlisted channel (same guild, parent, thread type). */
export async function checkThread(threadId: string, parentId: string, guildId: string, token: string,
  http: HttpGet, sleep: Sleep): Promise<Dict> {
  const th = await apiGet(`/channels/${threadId}`, token, http, sleep);
  if (!isDict(th) || pyStr(get(th, "guild_id")) !== guildId || pyStr(get(th, "parent_id")) !== parentId ||
    !THREAD_TYPES.includes(get(th, "type") as number)) {
    throw new ReadError(EXIT_CONFIG, "that thread is not under this alias's channel; stopping without reading");
  }
  return th;
}

/** Fetch newest first, return oldest first. */
export async function fetchMessages(channelId: string, limit: number, since: Date | null, token: string,
  http: HttpGet, sleep: Sleep): Promise<unknown[]> {
  const out: unknown[] = [];
  let before: string | null = null;
  while (out.length < limit) {
    const n = Math.min(PAGE_SIZE, limit - out.length);
    const q = `?limit=${n}` + (before ? `&before=${before}` : "");
    const page = await apiGet(`/channels/${channelId}/messages${q}`, token, http, sleep);
    if (!Array.isArray(page) || page.length === 0) break;
    let stop = false;
    for (const m of page) {
      if (since !== null && parseTs(getOr(m, "timestamp", "")).getTime() < since.getTime()) {
        stop = true;
        break;
      }
      out.push(m);
    }
    if (stop || page.length < n) break;
    const last: unknown = page[page.length - 1];
    if (!isDict(last) || !Object.hasOwn(last, "id")) throw new TypeError("message without an id"); // Python: KeyError
    before = pyStr(last.id);
  }
  out.reverse();
  return out;
}

/**
 * A thread's last activity (last message, or creation time). The archive time can be up to 7 days
 * after the last message, so it is used only when there is no last message ID.
 */
export function threadLast(t: unknown): Date {
  const times: Date[] = [];
  for (const x of [snowflakeTime(get(t, "last_message_id")), snowflakeTime(get(t, "id"))]) {
    if (x) times.push(x);
  }
  const meta = or(get(t, "thread_metadata"), {});
  if (!truthy(get(t, "last_message_id")) && truthy(get(meta, "archive_timestamp"))) {
    try {
      times.push(parseTs(get(meta, "archive_timestamp")));
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
  }
  if (!times.length) return new Date(0);
  return times.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
}

/** Threads under the channel (active + archived public), newest activity first. */
export async function fetchThreads(channelId: string, guildId: string, limit: number, since: Date | null,
  token: string, http: HttpGet, sleep: Sleep): Promise<unknown[]> {
  const active = await apiGet(`/guilds/${guildId}/threads/active`, token, http, sleep);
  const found = new Map<string, unknown>(); // insertion order (object keys would reorder numeric IDs)
  for (const t of pyIter(get(or(active, {}), "threads"))) {
    if (isDict(t) && pyStr(get(t, "parent_id")) === channelId) found.set(pyStr(get(t, "id")), t);
  }
  let before: unknown = null;
  let archived = 0;
  while (archived < limit) {
    const q = `?limit=${PAGE_SIZE}` + (truthy(before) ? `&before=${pyQuote(before)}` : "");
    const page = or(await apiGet(`/channels/${channelId}/threads/archived/public${q}`, token, http, sleep), {});
    const ts = pyIter(get(page, "threads")).filter(isDict);
    for (const t of ts) {
      const id = pyStr(get(t, "id"));
      if (!found.has(id)) found.set(id, t);
    }
    archived += ts.length;
    if (!ts.length || !truthy(get(page, "has_more"))) break;
    const last = get(or(get(ts[ts.length - 1], "thread_metadata"), {}), "archive_timestamp");
    if (!truthy(last) || (since !== null && parseTs(last).getTime() < since.getTime())) break;
    before = last;
  }
  const keyed = [...found.values()].map((t) => ({ t, last: threadLast(t).getTime() }));
  keyed.sort((a, b) => b.last - a.last); // stable, like Python's sorted(reverse=True)
  let threads = keyed;
  if (since !== null) threads = threads.filter((x) => x.last >= since.getTime());
  return threads.slice(0, limit).map((x) => x.t);
}

export interface ThreadRecord {
  id: string;
  name: string;
  last: string;
  messages: unknown;
  archived: boolean;
}

export function threadRecords(threads: unknown[]): ThreadRecord[] {
  return threads.map((t) => {
    const meta = or(get(t, "thread_metadata"), {});
    const msgCount = get(t, "message_count");
    return {
      id: pyStr(get(t, "id")),
      name: redact(oneLine(pyStr(or(get(t, "name"), "")))),
      last: localIsoSeconds(threadLast(t)),
      messages: msgCount === undefined ? null : msgCount,
      archived: truthy(get(meta, "archived")),
    };
  });
}
