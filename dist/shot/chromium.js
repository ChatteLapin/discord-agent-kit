/** One screenshot with an installed Chromium, driven over a pipe. No npm package, no open port. */
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
export class ShotError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'ShotError';
    }
}
const isExecutable = (path) => {
    try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
    }
    catch {
        return false;
    }
};
/** Browsers downloaded by Playwright, newest first; the small headless shell before the full browser. */
function playwrightBrowsers(env) {
    const roots = env['PLAYWRIGHT_BROWSERS_PATH'] ? [env['PLAYWRIGHT_BROWSERS_PATH']]
        : [join(homedir(), '.cache/ms-playwright'), join(homedir(), 'Library/Caches/ms-playwright')];
    const found = [];
    for (const kind of ['chromium_headless_shell-', 'chromium-']) {
        for (const root of roots.filter(r => existsSync(r))) {
            const versions = readdirSync(root).filter(d => d.startsWith(kind))
                .sort((a, b) => Number(b.slice(kind.length)) - Number(a.slice(kind.length)));
            for (const v of versions) {
                for (const platform of readdirSync(join(root, v))) {
                    for (const file of ['chrome-headless-shell', 'headless_shell', 'chrome', 'Chromium.app/Contents/MacOS/Chromium',
                        'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']) {
                        found.push(join(root, v, platform, file));
                    }
                }
            }
        }
    }
    return found;
}
/**
 * Where Chromium (or Chrome) is: `$DISCORD_SHOT_CHROMIUM`, then a browser downloaded by Playwright, then `PATH`,
 * then the usual place on macOS. null when there is none.
 */
export function findChromium(env = process.env) {
    const named = env['DISCORD_SHOT_CHROMIUM'];
    if (named)
        return isExecutable(named) ? named : null;
    const onPath = (env['PATH'] ?? '').split(delimiter).filter(Boolean).flatMap(dir => ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'].map(n => join(dir, n)));
    return [...playwrightBrowsers(env), ...onPath, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        .find(isExecutable) ?? null;
}
/** Chromium cannot draw a picture with a longer side than this. */
const MAX_PIXELS = 16_000;
/** The DevTools protocol over file descriptors 3 and 4: JSON messages separated by NUL. */
function connect(child) {
    const input = child.stdio[3];
    const output = child.stdio[4];
    const waiting = new Map();
    const events = new Map();
    let next = 1;
    let pieces = [];
    let ended = null;
    const end = (e) => {
        ended ??= e;
        for (const w of [...waiting.values(), ...events.values()])
            w.reject(ended);
        waiting.clear();
        events.clear();
    };
    input.on('error', e => end(new ShotError('FAILED', `lost the browser: ${e.message}`)));
    output.on('error', e => end(new ShotError('FAILED', `lost the browser: ${e.message}`)));
    output.on('data', (data) => {
        let from = 0;
        for (let at = data.indexOf(0); at !== -1; at = data.indexOf(0, from)) {
            const message = JSON.parse(Buffer.concat([...pieces, data.subarray(from, at)]).toString('utf8'));
            pieces = [];
            from = at + 1;
            if (/^(?:Inspector|Target)\.targetCrashed$/.test(String(message['method'])))
                end(new ShotError('FAILED', 'the page crashed'));
            events.get(message['method'])?.resolve();
            const w = waiting.get(message['id']);
            if (!w)
                continue;
            waiting.delete(message['id']);
            if (message['error'])
                w.reject(new ShotError('FAILED', `the browser refused: ${String(message['error'].message)}`));
            else
                w.resolve(message['result']);
        }
        if (from < data.length)
            pieces.push(data.subarray(from));
    });
    return {
        end,
        send(method, params = {}, sessionId) {
            return new Promise((resolve, reject) => {
                if (ended)
                    return reject(ended);
                const id = next++;
                waiting.set(id, { resolve, reject });
                input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
            });
        },
        once(method) {
            const event = new Promise((resolve, reject) => {
                if (ended)
                    reject(ended);
                else
                    events.set(method, { resolve, reject });
            });
            event.catch(() => undefined); // the caller may already have failed at an earlier step
            return event;
        },
    };
}
/** Browsers running now, killed if this process exits meanwhile. */
const running = new Set();
const killAll = () => running.forEach(kill);
/** Kill the browser with its helpers, and let go of the pipes a helper may still hold. */
function kill(child) {
    try {
        // It leads its own process group (`detached`), so a wrapper script does not leave the browser behind.
        if (process.platform !== 'win32' && child.pid !== undefined)
            process.kill(-child.pid, 'SIGKILL');
        else
            child.kill('SIGKILL');
    }
    catch {
        // Gone already.
    }
    for (const pipe of child.stdio ?? [])
        pipe?.destroy();
}
/**
 * Draw an HTML page and return the picture of all of it. The page runs no scripts and the browser reaches no
 * network. The browser and its temporary profile are gone when this returns, also after a failure.
 */
export async function captureHtml(html, opts) {
    const browser = opts.chromium ?? findChromium();
    if (!browser) {
        throw new ShotError('NO_CHROMIUM', 'no Chromium found: install one, or give its path in DISCORD_SHOT_CHROMIUM');
    }
    const interrupted = () => new ShotError('FAILED', 'interrupted');
    if (opts.signal?.aborted)
        throw interrupted();
    const dir = await mkdtemp(join(tmpdir(), 'discord-shot-'));
    let child;
    let exited = Promise.resolve();
    let timer;
    let onAbort;
    try {
        const file = join(dir, 'page.html');
        await writeFile(file, html, { mode: 0o600 });
        try {
            child = spawn(browser, [
                '--headless', '--remote-debugging-pipe', `--user-data-dir=${join(dir, 'profile')}`,
                '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
                '--disable-extensions', '--disable-sync', '--disable-component-update', '--disable-background-networking',
                '--disable-dev-shm-usage', '--force-color-profile=srgb', '--host-resolver-rules=MAP * ~NOTFOUND',
                ...(opts.noSandbox ? ['--no-sandbox'] : []),
            ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
        }
        catch (e) {
            throw new ShotError('NO_CHROMIUM', `cannot start ${browser}: ${e.message}`);
        }
        const started = child;
        const notStarted = new Promise((_resolve, reject) => {
            started.once('error', e => reject(new ShotError('NO_CHROMIUM', `cannot start ${browser}: ${e.message}`)));
        });
        notStarted.catch(() => undefined);
        // Without a pid or pipes (no such file, too many open files) only 'error' follows.
        if (started.pid === undefined || !started.stdio?.[4])
            return await notStarted;
        if (running.size === 0)
            process.once('exit', killAll);
        running.add(started);
        let stderr = '';
        started.stderr.on('data', (d) => { stderr = (stderr + d.toString('utf8')).slice(-2000); });
        const cdp = connect(started);
        exited = new Promise(resolve => {
            started.once('exit', code => {
                resolve();
                // The reason may still be on its way through stderr.
                setTimeout(() => {
                    const hint = /sandbox/i.test(stderr) && !opts.noSandbox ? ' (its sandbox cannot start here: see --no-sandbox)' : '';
                    cdp.end(new ShotError('FAILED', `the browser stopped (code ${String(code)})${hint}`));
                }, 50);
            });
        });
        const stopped = new Promise((_resolve, reject) => {
            timer = setTimeout(() => reject(new ShotError('TIMEOUT', `no picture after ${opts.timeoutMs} ms`)), opts.timeoutMs);
            onAbort = () => reject(interrupted());
            opts.signal?.addEventListener('abort', onAbort, { once: true });
            if (opts.signal?.aborted)
                onAbort();
        });
        const work = async () => {
            const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
            const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
            const page = (method, params) => cdp.send(method, params, sessionId);
            const size = (height, scale) => page('Emulation.setDeviceMetricsOverride', { width: opts.width, height, deviceScaleFactor: scale, mobile: false });
            await page('Emulation.setScriptExecutionDisabled', { value: true });
            await page('Inspector.enable');
            await page('Page.enable');
            await size(1, 1);
            const loaded = cdp.once('Page.loadEventFired');
            const went = await page('Page.navigate', { url: pathToFileURL(file).href });
            if (went['errorText'])
                throw new ShotError('FAILED', `the browser could not open the page: ${String(went['errorText'])}`);
            await loaded;
            const metrics = await page('Page.getLayoutMetrics');
            const height = Math.max(1, Math.ceil(metrics['cssContentSize'].height));
            const scale = Math.min(opts.scale, MAX_PIXELS / height);
            await size(height, scale);
            const { data } = await page('Page.captureScreenshot', { format: 'png' });
            return { png: Buffer.from(data, 'base64'), height, scale };
        };
        return await Promise.race([work(), stopped, notStarted]);
    }
    finally {
        clearTimeout(timer);
        if (onAbort)
            opts.signal?.removeEventListener('abort', onAbort);
        if (child && running.delete(child)) {
            kill(child);
            await exited;
            if (running.size === 0)
                process.removeListener('exit', killAll);
        }
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
}
