// Output: a fenced text block with a per-run nonce, or JSON marked as untrusted.

import type { ThreadRecord } from "./fetch.js";
import { pyStr } from "./py.js";
import type { MessageRecord } from "./text.js";
import { localIsoMinutesCompact, localIsoSeconds } from "./time.js";

/** "YYYY-MM-DD HH:MM" from a record's local isoformat time. */
function shortFromIso(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

export function renderText(alias: string, recs: MessageRecord[], omitted: number, now: Date, nonce: string,
  note: string): string {
  const lines = [
    `<discord-messages nonce="${nonce}" channel="${alias}" fetched="${localIsoMinutesCompact(now)}" count="${recs.length}">`,
    note,
  ];
  if (omitted) {
    lines.push(`(${omitted} older messages omitted by the size limit; narrow with --since or widen with --max-chars)`);
  }
  if (!recs.length) lines.push("(no matching messages)");
  for (const r of recs) {
    const body = r.text ? r.text.split("\n") : [""];
    lines.push(`[${shortFromIso(r.time)}] ${r.author}: ${body[0] ?? ""}`);
    for (const b of body.slice(1)) lines.push("  " + b);
    for (const p of r.images ?? []) lines.push(`  [saved: ${p}]`);
  }
  lines.push(`</discord-messages nonce="${nonce}">`);
  return lines.join("\n") + "\n";
}

export function renderJson(alias: string, recs: MessageRecord[], omitted: number, now: Date, note: string): string {
  return JSON.stringify({
    source: "discord", untrusted: true, note, channel: alias,
    fetched: localIsoSeconds(now), omitted, messages: recs,
  }, null, 2) + "\n";
}

export function renderThreadsText(alias: string, recs: ThreadRecord[], now: Date, nonce: string, note: string): string {
  const lines = [
    `<discord-messages nonce="${nonce}" channel="${alias}" kind="threads" fetched="${localIsoMinutesCompact(now)}" count="${recs.length}">`,
    note,
    `(Thread list. Read a thread with: discord-read ${alias} --thread <ID>)`,
  ];
  if (!recs.length) lines.push("(no matching threads)");
  for (const r of recs) {
    const extra: string[] = [];
    if (r.messages !== null) extra.push(`messages: ${pyStr(r.messages)}`);
    if (r.archived) extra.push("archived");
    const tail = extra.length ? ` (${extra.join(", ")})` : "";
    lines.push(`[${shortFromIso(r.last)}] ${r.id} "${r.name}"${tail}`);
  }
  lines.push(`</discord-messages nonce="${nonce}">`);
  return lines.join("\n") + "\n";
}

export function renderThreadsJson(alias: string, recs: ThreadRecord[], now: Date, note: string): string {
  return JSON.stringify({
    source: "discord", untrusted: true, note, channel: alias, kind: "threads",
    fetched: localIsoSeconds(now), threads: recs,
  }, null, 2) + "\n";
}
