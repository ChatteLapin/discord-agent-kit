// --save-images tests (ported from the original Python unittest suite).

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { HttpGet, HttpRequest } from "../src/reader/index.js";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";

process.env.TZ = "Asia/Tokyo";

const dr = await import("../src/reader/index.js");
const { CHAN, Ctx, FakeCdn, FakeHttp, GUILD, msg } = await import("./reader-helpers.js");

const URL_ = "https://cdn.discordapp.com/attachments/1/2/shot.png?ex=abc&is=def&hm=0123456789abcdef0123456789abcdef";
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

class ImgCtx extends Ctx {
  readonly saveDir: string;

  constructor() {
    super();
    this.writeConfig({ work: GUILD }, {
      battle: { guild: "work", id: CHAN, purpose: "battle logs", attachments: true },
      alerts: { guild: "work", id: "555555555555555555", purpose: "alerts" },
    });
    this.saveDir = join(this.tmp, "imgs");
  }

  att(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { filename: "shot.png", content_type: "image/png", size: 10, url: URL_, ...extra };
  }

  runSave(page: unknown[], cdn: InstanceType<typeof FakeCdn> | HttpGet, extra: string[] = []) {
    return this.run(["battle", "--save-images", this.saveDir, ...extra], this.httpWith([page]), cdn);
  }
}

function setup(t: { after: (fn: () => void) => void }): ImgCtx {
  const c = new ImgCtx();
  t.after(() => c.cleanup());
  return c;
}

function gitInit(dir: string): void {
  const r = spawnSync("git", ["init", "-q", dir]);
  assert.equal(r.status, 0);
}

describe("--save-images", () => {
  test("saves the image without sending the token, and prints no URL", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, enc("\x89PNG data")] });
    let r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], cdn);
    assert.equal(r.code, 0, r.err);
    const path = join(realpathSync(c.saveDir), "9001-0.png");
    assert.deepEqual(new Uint8Array(readFileSync(path)), enc("\x89PNG data"));
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.ok(r.out.includes(`[saved: ${path}]`));
    assert.ok(!r.out.includes("cdn.discordapp.com"));
    assert.ok(!("Authorization" in (cdn.calls[0]?.headers ?? {}))); // the token is never sent to the CDN
    assert.equal(cdn.calls[0]?.method, "GET");
    // The second run does not download again
    const cdn2 = new FakeCdn({});
    r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], cdn2);
    assert.deepEqual(cdn2.calls, []);
    assert.ok(r.out.includes(`[saved: ${path}]`));
  });

  test("JSON records have images", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, enc("x")] });
    const r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], cdn, ["--json"]);
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.out).messages[0].images, [join(realpathSync(c.saveDir), "9001-0.png")]);
  });

  test("skips non-images, large files and foreign hosts", async (t) => {
    const c = setup(t);
    const atts = [c.att({ filename: "a.txt", content_type: "text/plain" }),
      c.att({ filename: "b.png", content_type: "text/html" }),
      c.att({ size: dr.MAX_IMAGE_BYTES + 1 }),
      c.att({ url: "https://evil.example/x.png" }),
      c.att({ url: "http://cdn.discordapp.com/x.png" })];
    const cdn = new FakeCdn({});
    const r = await c.runSave([msg(1, "posted", 0, { attachments: atts })], cdn);
    assert.equal(r.code, 0);
    assert.deepEqual(cdn.calls, []);
    assert.ok(r.err.includes("too large"));
    assert.ok(r.err.includes("not a Discord CDN URL"));
  });

  test("the file name cannot escape the directory", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, enc("x")] });
    const r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att({ filename: "../../evil.png" })] })], cdn);
    assert.equal(r.code, 0);
    assert.deepEqual(readdirSync(c.saveDir), ["9001-0.png"]);
  });

  test("a download that is too large is not written", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, new Uint8Array(dr.MAX_IMAGE_BYTES + 1)] });
    const r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att({ size: null })] })], cdn);
    assert.equal(r.code, 0);
    assert.deepEqual(readdirSync(c.saveDir), []);
    assert.ok(r.err.includes("too large"));
  });

  test("pictures of a forwarded message are saved too", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, new Uint8Array([1])] });
    const r = await c.runSave([msg(1, "", 0, { message_snapshots: [{ message: { attachments: [c.att()] } }] })], cdn);
    assert.equal(r.code, 0);
    assert.equal(readdirSync(c.saveDir).length, 1);
  });

  test("only channels with the attachments flag", async (t) => {
    const c = setup(t);
    const http = new FakeHttp({});
    const r = await c.run(["alerts", "--save-images", c.saveDir], http, new FakeCdn({}));
    assert.equal(r.code, dr.EXIT_CONFIG);
    assert.ok(r.err.includes("attachments"));
    assert.deepEqual(http.calls, []);
  });

  test("refuses a tracked directory in git", (t) => {
    const c = setup(t);
    const repo = join(c.tmp, "repo");
    mkdirSync(join(repo, "ignored"), { recursive: true });
    gitInit(repo);
    writeFileSync(join(repo, ".gitignore"), "ignored/\n");
    assert.throws(() => dr.checkSaveDir(join(repo, "imgs")), dr.ReadError);
    assert.ok(dr.checkSaveDir(join(repo, "ignored", "imgs")));
  });

  test("a bad attachments value in the config", async (t) => {
    const c = setup(t);
    c.writeConfig({ work: GUILD }, { battle: { guild: "work", id: CHAN, attachments: "yes" } });
    const r = await c.run(["list"], new FakeHttp({}));
    assert.equal(r.code, dr.EXIT_CONFIG);
    assert.ok(r.err.includes("attachments"));
  });

  test("a CDN failure is skipped and the messages are still printed", async (t) => {
    const c = setup(t);
    const boom = (): never => {
      throw new dr.ReadError(dr.EXIT_HTTP, "cannot reach the image host (Discord CDN): timed out");
    };
    const r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], boom);
    assert.equal(r.code, 0);
    assert.ok(r.out.includes("posted"));
    assert.ok(r.err.includes("cannot reach"));
    assert.deepEqual(readdirSync(c.saveDir), []);
  });

  test("a symlink at the target is not followed", async (t) => {
    const c = setup(t);
    mkdirSync(c.saveDir);
    symlinkSync(join(c.tmp, "elsewhere"), join(c.saveDir, "9001-0.png"));
    const cdn = new FakeCdn({ [URL_]: [200, enc("x")] });
    const r = await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], cdn);
    assert.equal(r.code, 0);
    assert.deepEqual(cdn.calls, []);
    assert.ok(r.err.includes("symlink"));
    assert.ok(!existsSync(join(c.tmp, "elsewhere")));
  });

  test("no .part files are left", async (t) => {
    const c = setup(t);
    const cdn = new FakeCdn({ [URL_]: [200, enc("x")] });
    await c.runSave([msg(1, "posted", 0, { attachments: [c.att()] })], cdn);
    assert.deepEqual(readdirSync(c.saveDir), ["9001-0.png"]);
  });

  test("redirects are followed only within the CDN", async () => {
    // The Python test checked the redirect handler; here both the URL check and the downloader
    // (with a fake fetch) are exercised.
    assert.equal(dr.isCdnUrl("https://evil.example/x.png"), false);
    assert.equal(dr.isCdnUrl("http://cdn.discordapp.com/x.png"), false);
    assert.equal(dr.isCdnUrl("https://media.discordapp.net/x.png"), true);
    const fakeFetch = (location: string) => {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      const f = async (url: string, init: RequestInit): Promise<Response> => {
        calls.push({ url, init });
        if (calls.length === 1) return new Response(null, { status: 302, headers: { location } });
        return new Response("img", { status: 200 });
      };
      return { calls, f };
    };
    const req: HttpRequest = { method: "GET", url: URL_, headers: { "User-Agent": dr.USER_AGENT } };
    for (const bad of ["https://evil.example/x.png", "http://cdn.discordapp.com/x.png"]) {
      const ff = fakeFetch(bad);
      const res = await dr.fetchImage(req, ff.f);
      assert.equal(res.status, 302, bad);
      assert.equal(ff.calls.length, 1, bad);
    }
    const ok = fakeFetch("https://media.discordapp.net/x.png");
    const res = await dr.fetchImage(req, ok.f);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, enc("img"));
    assert.deepEqual(ok.calls.map((x) => x.url), [URL_, "https://media.discordapp.net/x.png"]);
    for (const call of ok.calls) {
      assert.equal(call.init.method, "GET");
      assert.equal(call.init.redirect, "manual");
    }
  });

  test("a bad URL is skipped", () => {
    assert.equal(dr.cdnUrl({ url: "https://[x" }), null);
  });

  test("a refused directory is not created", (t) => {
    const c = setup(t);
    const repo = join(c.tmp, "repo2");
    mkdirSync(repo);
    gitInit(repo);
    assert.throws(() => dr.checkSaveDir(join(repo, "imgs")), dr.ReadError);
    assert.ok(!existsSync(join(repo, "imgs")));
  });
  test("a directory whose pictures are not ignored is refused", (t) => {
    const c = setup(t);
    const repo = join(c.tmp, "repo3");
    mkdirSync(repo);
    gitInit(repo);
    writeFileSync(join(repo, ".gitignore"), "shots/*\n!shots/*.jpg\nall/*\n");
    assert.throws(() => dr.checkSaveDir(join(repo, "shots")), /not ignored/);
    assert.ok(dr.checkSaveDir(join(repo, "all")));
  });
  test("a git that fails (not just a missing git) stops the save", (t) => {
    const c = setup(t);
    const bin = join(c.tmp, "fakebin");
    mkdirSync(bin);
    // git that dies by a signal, like a timeout kill
    writeFileSync(join(bin, "git"), "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
    const oldPath = process.env.PATH;
    t.after(() => { process.env.PATH = oldPath; });
    process.env.PATH = bin;
    assert.throws(() => dr.checkSaveDir(join(c.tmp, "out-a")), /could not check with git/);
    assert.ok(!existsSync(join(c.tmp, "out-a")));
    // git that does not trust the repository, or a broken one: may well be a tracked place
    writeFileSync(join(bin, "git"), "#!/bin/sh\necho 'fatal: detected dubious ownership in repository' >&2\nexit 128\n", { mode: 0o755 });
    assert.throws(() => dr.checkSaveDir(join(c.tmp, "out-c")), /could not check with git/);
    // no git at all: treated as outside a work tree
    process.env.PATH = join(c.tmp, "empty-bin");
    assert.ok(dr.checkSaveDir(join(c.tmp, "out-b")));
  });
});

