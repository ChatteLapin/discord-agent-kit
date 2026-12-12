// Structural safety checks for the reader (not in the original Python suite), plus checks for the
// intended differences of the TypeScript port and for the Unicode-aware regex adaptations.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.TZ = "Asia/Tokyo";

const dr = await import("../src/reader/index.js");
const { CHAN, Ctx, FakeCdn, FakeHttp, GUILD, msg, sf } = await import("./reader-helpers.js");

const READER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "reader");

function setup(t: { after: (fn: () => void) => void }): InstanceType<typeof Ctx> {
  const c = new Ctx();
  t.after(() => c.cleanup());
  return c;
}

describe("safety", () => {
  test("src/reader imports only node: built-ins and its own modules", () => {
    const files = readdirSync(READER_DIR).filter((f) => f.endsWith(".ts"));
    assert.ok(files.length >= 5);
    const specRe = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
    for (const f of files) {
      const src = readFileSync(join(READER_DIR, f), "utf8");
      assert.ok(!src.includes("discord.js\""), `${f} mentions discord.js`);
      for (const m of src.matchAll(specRe)) {
        const spec = m[1] ?? "";
        const ok = spec.startsWith("node:") || /^\.\/[A-Za-z0-9_-]+\.js$/.test(spec);
        assert.ok(ok, `${f} imports ${spec}`);
        assert.ok(!spec.includes("bot"), `${f} imports ${spec}`);
      }
    }
  });

  test("every request the reader makes is GET", async (t) => {
    const c = setup(t);
    c.writeConfig({ work: GUILD }, {
      alerts: { guild: "work", id: CHAN, attachments: true },
      forum: { guild: "work", id: "777777777777777771" },
    });
    const url = "https://cdn.discordapp.com/attachments/1/2/a.png";
    const http = new FakeHttp({
      [`/channels/${CHAN}`]: [[429, { retry_after: 0.1 }], [200, { guild_id: GUILD }]],
      [`/channels/${CHAN}/messages`]: [[200, [msg(1, "x", 0, {
        attachments: [{ filename: "a.png", content_type: "image/png", url }] })]]],
      "/channels/777777777777777771": [[200, { guild_id: GUILD, type: 15 }]],
      [`/guilds/${GUILD}/threads/active`]: [[200, { threads: [{ id: sf(1), parent_id: "777777777777777771", name: "t" }] }]],
      "/channels/777777777777777771/threads/archived/public": [[200, { threads: [], has_more: false }]],
    });
    const cdn = new FakeCdn({ [url]: [200, new Uint8Array([1])] });
    let r = await c.run(["alerts", "--save-images", `${c.tmp}/imgs`], http, cdn);
    assert.equal(r.code, 0, r.err);
    r = await c.run(["forum"], http);
    assert.equal(r.code, 0, r.err);
    const all = [...http.calls, ...cdn.calls];
    assert.equal(all.length, 7);
    for (const call of all) assert.equal(call.method, "GET", call.url);

    // The real transports pass GET to fetch and refuse anything else
    const seen: RequestInit[] = [];
    const fakeFetch = async (_u: string, init: RequestInit): Promise<Response> => {
      seen.push(init);
      return new Response("{}", { status: 200 });
    };
    await dr.fetchGet({ method: "GET", url: dr.API + "/x", headers: {} }, fakeFetch);
    await dr.fetchImage({ method: "GET", url, headers: {} }, fakeFetch);
    assert.deepEqual(seen.map((i) => i.method), ["GET", "GET"]);
    const post = { method: "POST", url: dr.API + "/x", headers: {} } as unknown as import("../src/reader/index.js").HttpRequest;
    await assert.rejects(dr.fetchGet(post, fakeFetch), TypeError);
    await assert.rejects(dr.fetchImage(post, fakeFetch), TypeError);
    assert.equal(seen.length, 2);
  });
});

describe("port-specific behaviour", () => {
  test("usage errors exit 2, --help exits 0", async (t) => {
    const c = setup(t);
    for (const argv of [[], ["alerts", "extra"], ["alerts", "--nope"], ["alerts", "--limit", "x"], ["alerts", "--json=1"]]) {
      const http = new FakeHttp({});
      const r = await c.run(argv, http);
      assert.equal(r.code, dr.EXIT_USAGE, argv.join(" "));
      assert.ok(r.err.includes("usage: discord-read"), argv.join(" "));
      assert.deepEqual(http.calls, []);
    }
    const r = await c.run(["--help"]);
    assert.equal(r.code, 0);
    assert.ok(r.out.startsWith("usage: discord-read"));
  });

  test("the optional rules path is appended to the note", async (t) => {
    const c = setup(t);
    c.writeConfig({ work: GUILD }, { alerts: { guild: "work", id: CHAN } }, { rules: "~/rules/discord.md" });
    let r = await c.run(["alerts"], c.httpWith([[msg(1, "x")]]));
    assert.equal(r.out.split("\n")[1], `${dr.NOTE_BASE} See ~/rules/discord.md.`);
    r = await c.run(["alerts", "--json"], c.httpWith([[msg(1, "x")]]));
    assert.equal(JSON.parse(r.out).note, `${dr.NOTE_BASE} See ~/rules/discord.md.`);
    c.writeConfig({ work: GUILD }, { alerts: { guild: "work", id: CHAN } }, { rules: 1 });
    r = await c.run(["list"]);
    assert.equal(r.code, dr.EXIT_CONFIG);
  });

  test("config file from DISCORD_READ_CONFIG", async (t) => {
    const c = setup(t);
    const prev = process.env.DISCORD_READ_CONFIG;
    process.env.DISCORD_READ_CONFIG = c.configFile;
    t.after(() => {
      if (prev === undefined) delete process.env.DISCORD_READ_CONFIG;
      else process.env.DISCORD_READ_CONFIG = prev;
    });
    const out = { value: "", write(s: string) { this.value += s; } };
    const code = await dr.main(["list"], { out, err: out });
    assert.equal(code, 0);
    assert.ok(out.value.includes("alerts\twork"));
  });

  test("prototype keys are not aliases", async (t) => {
    const c = setup(t);
    for (const alias of ["constructor", "__proto__", "toString"]) {
      const http = new FakeHttp({});
      const r = await c.run([alias], http);
      assert.equal(r.code, dr.EXIT_CONFIG, alias);
      assert.deepEqual(http.calls, []);
    }
  });

  test("redaction keeps Python's Unicode semantics", () => {
    // Expected values were produced with the original Python implementation.
    const cases: Array<[string, string]> = [
      ["\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18\uff19\uff10\uff11\uff12", dr.PII], // full-width digits are \d
      ["\u3042MTA5ODc2NTQzMjEwOTg3NjU0.GaBcDe.abcdefghijklmnopqrstuvwxyz12345",
        "\u3042MTA5ODc2NTQzMjEwOTg3NjU0.GaBcDe.abcdefghijklmnopqrstuvwxyz12345"], // no \b after a kana
      ["\u00e9sk-abcdefghijklmnopqrstu x-sk-abcdefghijklmnopqrstu", `\u00e9sk-abcdefghijklmnopqrstu x-${dr.KEY}`],
      ["\u017fecret=abcdefg", `\u017fecret=${dr.KEY}`], // re.I: long s matches s
      ["ap\u0130_key=abcdefg", `ap\u0130_key=${dr.KEY}`], // re.I: dotted capital I matches i
      ["ap\u0131_key=abcdefg", `ap\u0131_key=${dr.KEY}`], // re.I: dotless i matches i
      ["to\u212aen=abc\u017fefg", `to\u212aen=${dr.KEY}`], // Kelvin sign matches k
      ["\u212atoken=abcdefgh", "\u212atoken=abcdefgh"], // Kelvin sign counts as [A-Za-z] in the lookbehind
      ["\u00e9token=abcdefgh", `\u00e9token=${dr.KEY}`],
      ["https://\u00e9.discord.com/api/webhooks/1/x", dr.KEY],
      ["http\u017f://DISCORD.COM/API/WEBHOOKS/1/x", dr.KEY],
      ["mail \u9023\u7d61foo@example.com\u3067\u3059", `mail ${dr.PII}`], // \w includes CJK letters
    ];
    for (const [input, expected] of cases) assert.equal(dr.redact(input), expected, input);
  });

  test("markup keeps Python's Unicode semantics", () => {
    assert.equal(
      dr.replaceMarkup("<t:\uff11\uff17\uff10\uff10\uff10\uff10\uff10\uff10\uff10\uff10> <:\u00e9mo:12> <@\u0663>", {}),
      "2023-11-15 07:13 :\u00e9mo: @user");
    assert.equal(dr.replaceMarkup("<t:99999999999999999999>", {}), "<t:99999999999999999999>");
  });
});

test("the CLI stops quietly when the output pipe closes early", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "dr-epipe-"));
  const cfg = join(dir, "channels.json");
  writeFileSync(cfg, JSON.stringify({ guilds: { g: "111111111111111111" }, channels: Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`alias${i}`, { guild: "g", id: "222222222222222222", purpose: "x".repeat(50) }])) }));
  const cli = new URL("../src/reader/cli.ts", import.meta.url).pathname;
  const r = spawnSync("sh", ["-c", `node --import tsx "${cli}" list | head -1`], { env: { ...process.env, DISCORD_READ_CONFIG: cfg }, encoding: "utf8" });
  assert.equal(r.stderr.includes("EPIPE"), false, r.stderr);
  assert.equal(r.stdout.split("\n").filter(Boolean).length, 1);
});
