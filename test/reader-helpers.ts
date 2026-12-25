// Shared fixtures for the reader tests. No network: Discord is replaced by a fake HTTP route table.
// Import this module only after process.env.TZ has been set.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as dr from "../src/reader/index.js";

export const TOKEN = "TESTTOKEN.abcdef.ghijklmnopqrstuvwxyz0123456";
/** Looks like a real bot token. Put together here, so that secret scanners do not take the source for a leak. */
export const TOKEN_LIKE = ["MTA5ODc2NTQzMjEwOTg3NjU0", "GaBcDe", "abcdefghijklmnopqrstuvwxyz12345"].join(".");
export const GUILD = "111111111111111111";
export const OTHER_GUILD = "222222222222222222";
export const CHAN = "333333333333333333";
export const NOW = new Date("2026-12-03T15:00:00+09:00");
export const MINUTE = 60000;

type Json = unknown;

export function msg(i: number, text = "", minutesAgo = 0, extra: Record<string, Json> = {}): Record<string, Json> {
  const ts = new Date(NOW.getTime() - minutesAgo * MINUTE).toISOString().replace("Z", "+00:00");
  return {
    id: String(9000 + i), timestamp: ts,
    author: { id: "444444444444444444", username: "notifier", bot: true },
    content: text,
    ...extra,
  };
}

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
}

/** Returns a queue of (status, body) per path and records every call (method, URL, headers). */
export class FakeHttp {
  readonly routes: Map<string, Array<[number, Json]>>;
  readonly calls: Call[] = [];

  constructor(routes: Record<string, Array<[number, Json]>>) {
    this.routes = new Map(Object.entries(routes).map(([k, v]) => [k, [...v]]));
  }

  readonly handler = (req: dr.HttpRequest): dr.HttpResponse => {
    this.calls.push({ method: req.method, url: req.url, headers: { ...req.headers } });
    assert.equal(req.method, "GET");
    const path = req.url.slice(dr.API.length);
    const key = path.split("?")[0] ?? "";
    const queue = this.routes.get(key);
    const next = queue?.shift();
    if (!next) throw new assert.AssertionError({ message: `unexpected call: ${path}` });
    const [status, body] = next;
    return { status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) };
  };

  get urls(): string[] {
    return this.calls.map((c) => c.url);
  }
}

/** A fake CDN: (status, bytes) per URL, records calls. */
export class FakeCdn {
  readonly routes: Map<string, [number, Uint8Array]>;
  readonly calls: Call[] = [];

  constructor(routes: Record<string, [number, Uint8Array]> = {}) {
    this.routes = new Map(Object.entries(routes));
  }

  readonly handler = (req: dr.HttpRequest): dr.HttpResponse => {
    this.calls.push({ method: req.method, url: req.url, headers: { ...req.headers } });
    const [status, body] = this.routes.get(req.url) ?? [404, new Uint8Array(0)];
    return { status, headers: {}, body };
  };
}

export class StringWriter {
  value = "";

  write(s: string): boolean {
    this.value += s;
    return true;
  }
}

export interface RunResult {
  code: number;
  out: string;
  err: string;
  sleeps: number[];
}

/** A temporary directory with a token file (600) and a config file. */
export class Ctx {
  readonly tmp: string;
  readonly tokenFile: string;
  readonly configFile: string;

  constructor() {
    this.tmp = mkdtempSync(join(tmpdir(), "discord-read-test-"));
    this.tokenFile = join(this.tmp, "token");
    writeFileSync(this.tokenFile, TOKEN + "\n");
    chmodSync(this.tokenFile, 0o600);
    this.configFile = join(this.tmp, "channels.json");
    this.writeConfig({ work: GUILD, home: "" });
  }

  cleanup(): void {
    rmSync(this.tmp, { recursive: true, force: true });
  }

  writeConfig(guilds: Record<string, Json>, channels?: Record<string, Json>, extra: Record<string, Json> = {}): void {
    const ch = channels ?? {
      alerts: { guild: "work", id: CHAN, purpose: "alert feed" },
      "home-alerts": { guild: "home", id: "555555555555555555", purpose: "home" },
    };
    writeFileSync(this.configFile, JSON.stringify({ guilds, channels: ch, ...extra }));
  }

  async run(argv: string[], http?: FakeHttp | dr.HttpGet, download?: FakeCdn | dr.HttpGet): Promise<RunResult> {
    const out = new StringWriter();
    const err = new StringWriter();
    const sleeps: number[] = [];
    const opts: dr.MainOptions = {
      sleep: (s: number) => { sleeps.push(s); },
      now: NOW,
      tokenFile: this.tokenFile,
      configFile: this.configFile,
      out,
      err,
    };
    if (http) opts.http = http instanceof FakeHttp ? http.handler : http;
    if (download) opts.download = download instanceof FakeCdn ? download.handler : download;
    const code = await dr.main(argv, opts);
    return { code, out: out.value, err: err.value, sleeps };
  }

  httpWith(pages: Json[][], guild = GUILD): FakeHttp {
    return new FakeHttp({
      [`/channels/${CHAN}`]: [[200, { id: CHAN, guild_id: guild }]],
      [`/channels/${CHAN}/messages`]: pages.map((p): [number, Json] => [200, p]),
    });
  }
}

/** Snowflake for a time minutesAgo before NOW. */
export function sf(minutesAgo: number): string {
  const ms = BigInt(NOW.getTime() - minutesAgo * MINUTE) - dr.DISCORD_EPOCH_MS;
  return String(ms << 22n);
}
