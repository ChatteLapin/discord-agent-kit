// Saving image attachments (--save-images). Only for channels with "attachments": true.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants as fsc, linkSync, lstatSync, mkdirSync, openSync, readlinkSync, statSync, unlinkSync, writeSync, } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { EXIT_CONFIG, IMAGE_EXTS, MAX_IMAGE_BYTES, MAX_IMAGES, ReadError, USER_AGENT } from "./constants.js";
import { expandUser } from "./config.js";
import { cdnUrl } from "./http.js";
import { asciiDigits, get, isDict, or, pyIter, pyStr } from "./py.js";
function errCode(e) {
    const code = e?.code;
    if (typeof code === "string")
        return code;
    return e instanceof Error ? e.constructor.name : typeof e;
}
function isLink(p) {
    try {
        return lstatSync(p).isSymbolicLink();
    }
    catch {
        return false;
    }
}
function isDir(p) {
    try {
        return statSync(p).isDirectory();
    }
    catch {
        return false;
    }
}
function exists(p) {
    try {
        statSync(p);
        return true;
    }
    catch {
        return false;
    }
}
function isFile(p) {
    try {
        return statSync(p).isFile();
    }
    catch {
        return false;
    }
}
/**
 * os.path.realpath(path, strict=False): resolves symlinks component by component (so ".." after a
 * symlink is applied to the link target) and tolerates components that do not exist yet.
 */
export function realpath(p) {
    const start = p.startsWith("/") ? p : process.cwd() + "/" + p;
    return resolvePath(joinRealpath("/", start, new Map()));
}
function joinRealpath(base, rest, seen) {
    let cur = base;
    let r = rest;
    if (r.startsWith("/")) {
        r = r.slice(1);
        cur = "/";
    }
    const names = r.split("/");
    for (let i = 0; i < names.length; i++) {
        const name = names[i] ?? "";
        if (name === "" || name === ".")
            continue;
        if (name === "..") {
            cur = cur === "/" ? "/" : dirname(cur);
            continue;
        }
        const next = cur === "/" ? "/" + name : cur + "/" + name;
        if (!isLink(next)) {
            cur = next;
            continue;
        }
        if (seen.has(next)) {
            const known = seen.get(next);
            if (known) {
                cur = known;
                continue;
            }
            return join(next, ...names.slice(i + 1)); // symlink loop: stop resolving
        }
        seen.set(next, null);
        let target;
        try {
            target = readlinkSync(next);
        }
        catch {
            cur = next;
            continue;
        }
        cur = joinRealpath(cur, target, seen);
        seen.set(next, cur);
    }
    return cur;
}
function existingParent(p) {
    let cur = p;
    while (!isDir(cur)) {
        const parent = dirname(cur);
        if (parent === cur)
            break;
        cur = parent;
    }
    return cur;
}
/** Check that the save directory stays out of git (unless ignored), then create it (700). */
export function checkSaveDir(path) {
    const d = realpath(expandUser(path));
    if (exists(d) && !isDir(d)) {
        throw new ReadError(EXIT_CONFIG, `save directory is not a directory: ${path}`);
    }
    const base = existingParent(d);
    // No git installed means "not inside a work tree". Any other git failure (a timeout, a crash)
    // stops the save: images show other people's names, so do not guess (stricter than the Python version).
    const gitFailed = (r) => r.error !== undefined ? errCode(r.error) !== "ENOENT" : r.status === null;
    const refuse = () => {
        throw new ReadError(EXIT_CONFIG, `could not check with git whether the save directory is tracked: ${path}`);
    };
    const inside = spawnSync("git", ["-C", base, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });
    if (gitFailed(inside))
        refuse();
    // Git also fails when it does not trust the repository (another owner) or the repository is broken.
    // Only "there is no repository here or above" counts as outside.
    if (!inside.error && inside.status !== 0 && !/not a git repository \(or any/.test(inside.stderr ?? ""))
        refuse();
    if (!inside.error && (inside.stdout ?? "").trim() === "true") {
        // Inside a work tree: only places ignored by .gitignore etc.
        // Ask about file names like the ones saved here, not about the directory: "shots/*" with "!shots/*.png"
        // ignores the directory's contents but not the pictures. check-ignore works on paths that do not exist yet
        // (exit 0 = ignored, 1 = not ignored).
        const allIgnored = [...new Set(IMAGE_EXTS.values())].every((ext) => {
            const ignored = spawnSync("git", ["-C", base, "check-ignore", "-q", join(d, `100000000000000000-0.${ext}`)], { timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
            if (ignored.error !== undefined || ignored.status === null || ignored.status > 1)
                refuse();
            return ignored.status === 0;
        });
        if (!allIgnored) {
            throw new ReadError(EXIT_CONFIG, `save directory is inside a git work tree and not ignored: ${path}; use a place outside git or inside .gitignore`);
        }
    }
    try {
        mkdirSync(d, { recursive: true, mode: 0o700 });
    }
    catch (e) {
        throw new ReadError(EXIT_CONFIG, `cannot create the save directory: ${path} (${errCode(e)})`);
    }
    return d;
}
/** The saved file extension for an image attachment, or null when it is not an allowed image. */
export function imageExt(a) {
    const ctype = pyStr(or(get(a, "content_type"), "")).toLowerCase();
    const name = pyStr(or(get(a, "filename"), ""));
    const dot = name.lastIndexOf(".");
    const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
    if (!ctype.startsWith("image/"))
        return null;
    return IMAGE_EXTS.get(ext) ?? null;
}
/** Write to a temporary name, then link to the final name only if it does not exist yet. */
function writeNew(path, body, skipped, label) {
    const part = `${path}.${randomBytes(4).toString("hex")}.part`;
    let created = false; // remove the temporary file only if this run created it
    try {
        const fd = openSync(part, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL, 0o600);
        created = true;
        try {
            let off = 0;
            while (off < body.byteLength)
                off += writeSync(fd, body, off, body.byteLength - off);
        }
        finally {
            closeSync(fd);
        }
        linkSync(part, path); // EEXIST when the name is taken (never overwrite)
        return true;
    }
    catch (e) {
        if (errCode(e) === "EEXIST")
            return false;
        skipped.push(`${label}: cannot write (${errCode(e)})`);
        return false;
    }
    finally {
        if (created) {
            try {
                unlinkSync(part);
            }
            catch {
                // already gone
            }
        }
    }
}
/**
 * Save the image attachments of the selected messages and add "images" (saved paths) to their
 * records. Returns the number of images saved. The bot token is never sent to the CDN and the
 * (signed) URLs are never printed. Existing files with the same name are not downloaded again.
 */
export async function saveImages(pairs, saveDir, download, err) {
    let saved = 0;
    const skipped = [];
    for (const [rec, m] of pairs) {
        const mid = pyStr(or(get(m, "id"), ""));
        if (!asciiDigits(mid))
            continue;
        const paths = [];
        // The message's own attachments, then those of the messages it forwards (listed in the text as well)
        const atts = [m, ...pyIter(get(m, "message_snapshots")).map((s) => get(or(s, {}), "message"))]
            .flatMap((x) => pyIter(get(or(x, {}), "attachments")));
        for (let i = 0; i < atts.length; i++) {
            const a = atts[i];
            if (!isDict(a))
                continue;
            const ext = imageExt(a);
            if (ext === null)
                continue;
            const label = `${mid}-${i}`;
            const path = join(saveDir, `${label}.${ext}`);
            if (isLink(path)) {
                skipped.push(`${label}: a symlink with the same name exists in the save directory`);
                continue;
            }
            if (exists(path)) {
                paths.push(path);
                continue;
            }
            if (saved >= MAX_IMAGES) {
                skipped.push(`${label}: exceeded the per-run limit of ${MAX_IMAGES} images`);
                continue;
            }
            const size = get(a, "size");
            if (typeof size === "number" && Number.isInteger(size) && size > MAX_IMAGE_BYTES) {
                skipped.push(`${label}: too large (${size} bytes)`);
                continue;
            }
            const url = cdnUrl(a);
            if (url === null) {
                skipped.push(`${label}: not a Discord CDN URL`);
                continue;
            }
            let status;
            let body;
            try {
                ({ status, body } = await download({ method: "GET", url, headers: { "User-Agent": USER_AGENT } }));
            }
            catch (e) {
                if (e instanceof ReadError) {
                    skipped.push(`${label}: ${e.message}`);
                    continue;
                }
                throw e;
            }
            if (status !== 200 || body.byteLength === 0) {
                skipped.push(`${label}: CDN returned ${status}`);
                continue;
            }
            if (body.byteLength > MAX_IMAGE_BYTES) {
                skipped.push(`${label}: too large`);
                continue;
            }
            if (writeNew(path, body, skipped, label)) {
                paths.push(path);
                saved++;
            }
            else if (isFile(path) && !isLink(path)) {
                paths.push(path); // written by a concurrent run
            }
        }
        if (paths.length)
            rec.images = paths;
    }
    for (const s of skipped)
        err.write(`discord-read: image not saved: ${s}\n`);
    return saved;
}
