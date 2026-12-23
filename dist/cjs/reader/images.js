"use strict";
// Saving image attachments (--save-images). Only for channels with "attachments": true.
Object.defineProperty(exports, "__esModule", { value: true });
exports.realpath = realpath;
exports.checkSaveDir = checkSaveDir;
exports.imageExt = imageExt;
exports.saveImages = saveImages;
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const constants_js_1 = require("./constants.js");
const config_js_1 = require("./config.js");
const http_js_1 = require("./http.js");
const py_js_1 = require("./py.js");
function errCode(e) {
    const code = e?.code;
    if (typeof code === "string")
        return code;
    return e instanceof Error ? e.constructor.name : typeof e;
}
function isLink(p) {
    try {
        return (0, node_fs_1.lstatSync)(p).isSymbolicLink();
    }
    catch {
        return false;
    }
}
function isDir(p) {
    try {
        return (0, node_fs_1.statSync)(p).isDirectory();
    }
    catch {
        return false;
    }
}
function exists(p) {
    try {
        (0, node_fs_1.statSync)(p);
        return true;
    }
    catch {
        return false;
    }
}
function isFile(p) {
    try {
        return (0, node_fs_1.statSync)(p).isFile();
    }
    catch {
        return false;
    }
}
/**
 * os.path.realpath(path, strict=False): resolves symlinks component by component (so ".." after a
 * symlink is applied to the link target) and tolerates components that do not exist yet.
 */
function realpath(p) {
    const start = p.startsWith("/") ? p : process.cwd() + "/" + p;
    return (0, node_path_1.resolve)(joinRealpath("/", start, new Map()));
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
            cur = cur === "/" ? "/" : (0, node_path_1.dirname)(cur);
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
            return (0, node_path_1.join)(next, ...names.slice(i + 1)); // symlink loop: stop resolving
        }
        seen.set(next, null);
        let target;
        try {
            target = (0, node_fs_1.readlinkSync)(next);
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
        const parent = (0, node_path_1.dirname)(cur);
        if (parent === cur)
            break;
        cur = parent;
    }
    return cur;
}
/** Check that the save directory stays out of git (unless ignored), then create it (700). */
function checkSaveDir(path) {
    const d = realpath((0, config_js_1.expandUser)(path));
    if (exists(d) && !isDir(d)) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `save directory is not a directory: ${path}`);
    }
    const base = existingParent(d);
    // No git installed means "not inside a work tree". Any other git failure (a timeout, a crash)
    // stops the save: images show other people's names, so do not guess (stricter than the Python version).
    const gitFailed = (r) => r.error !== undefined ? errCode(r.error) !== "ENOENT" : r.status === null;
    const refuse = () => {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `could not check with git whether the save directory is tracked: ${path}`);
    };
    const inside = (0, node_child_process_1.spawnSync)("git", ["-C", base, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });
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
        const allIgnored = [...new Set(constants_js_1.IMAGE_EXTS.values())].every((ext) => {
            const ignored = (0, node_child_process_1.spawnSync)("git", ["-C", base, "check-ignore", "-q", (0, node_path_1.join)(d, `100000000000000000-0.${ext}`)], { timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
            if (ignored.error !== undefined || ignored.status === null || ignored.status > 1)
                refuse();
            return ignored.status === 0;
        });
        if (!allIgnored) {
            throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `save directory is inside a git work tree and not ignored: ${path}; use a place outside git or inside .gitignore`);
        }
    }
    try {
        (0, node_fs_1.mkdirSync)(d, { recursive: true, mode: 0o700 });
    }
    catch (e) {
        throw new constants_js_1.ReadError(constants_js_1.EXIT_CONFIG, `cannot create the save directory: ${path} (${errCode(e)})`);
    }
    return d;
}
/** The saved file extension for an image attachment, or null when it is not an allowed image. */
function imageExt(a) {
    const ctype = (0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)(a, "content_type"), "")).toLowerCase();
    const name = (0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)(a, "filename"), ""));
    const dot = name.lastIndexOf(".");
    const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
    if (!ctype.startsWith("image/"))
        return null;
    return constants_js_1.IMAGE_EXTS.get(ext) ?? null;
}
/** Write to a temporary name, then link to the final name only if it does not exist yet. */
function writeNew(path, body, skipped, label) {
    const part = `${path}.${(0, node_crypto_1.randomBytes)(4).toString("hex")}.part`;
    let created = false; // remove the temporary file only if this run created it
    try {
        const fd = (0, node_fs_1.openSync)(part, node_fs_1.constants.O_WRONLY | node_fs_1.constants.O_CREAT | node_fs_1.constants.O_EXCL, 0o600);
        created = true;
        try {
            let off = 0;
            while (off < body.byteLength)
                off += (0, node_fs_1.writeSync)(fd, body, off, body.byteLength - off);
        }
        finally {
            (0, node_fs_1.closeSync)(fd);
        }
        (0, node_fs_1.linkSync)(part, path); // EEXIST when the name is taken (never overwrite)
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
                (0, node_fs_1.unlinkSync)(part);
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
async function saveImages(pairs, saveDir, download, err) {
    let saved = 0;
    const skipped = [];
    for (const [rec, m] of pairs) {
        const mid = (0, py_js_1.pyStr)((0, py_js_1.or)((0, py_js_1.get)(m, "id"), ""));
        if (!(0, py_js_1.asciiDigits)(mid))
            continue;
        const paths = [];
        // The message's own attachments, then those of the messages it forwards (listed in the text as well)
        const atts = [m, ...(0, py_js_1.pyIter)((0, py_js_1.get)(m, "message_snapshots")).map((s) => (0, py_js_1.get)((0, py_js_1.or)(s, {}), "message"))]
            .flatMap((x) => (0, py_js_1.pyIter)((0, py_js_1.get)((0, py_js_1.or)(x, {}), "attachments")));
        for (let i = 0; i < atts.length; i++) {
            const a = atts[i];
            if (!(0, py_js_1.isDict)(a))
                continue;
            const ext = imageExt(a);
            if (ext === null)
                continue;
            const label = `${mid}-${i}`;
            const path = (0, node_path_1.join)(saveDir, `${label}.${ext}`);
            if (isLink(path)) {
                skipped.push(`${label}: a symlink with the same name exists in the save directory`);
                continue;
            }
            if (exists(path)) {
                paths.push(path);
                continue;
            }
            if (saved >= constants_js_1.MAX_IMAGES) {
                skipped.push(`${label}: exceeded the per-run limit of ${constants_js_1.MAX_IMAGES} images`);
                continue;
            }
            const size = (0, py_js_1.get)(a, "size");
            if (typeof size === "number" && Number.isInteger(size) && size > constants_js_1.MAX_IMAGE_BYTES) {
                skipped.push(`${label}: too large (${size} bytes)`);
                continue;
            }
            const url = (0, http_js_1.cdnUrl)(a);
            if (url === null) {
                skipped.push(`${label}: not a Discord CDN URL`);
                continue;
            }
            let status;
            let body;
            try {
                ({ status, body } = await download({ method: "GET", url, headers: { "User-Agent": constants_js_1.USER_AGENT } }));
            }
            catch (e) {
                if (e instanceof constants_js_1.ReadError) {
                    skipped.push(`${label}: ${e.message}`);
                    continue;
                }
                throw e;
            }
            if (status !== 200 || body.byteLength === 0) {
                skipped.push(`${label}: CDN returned ${status}`);
                continue;
            }
            if (body.byteLength > constants_js_1.MAX_IMAGE_BYTES) {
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
