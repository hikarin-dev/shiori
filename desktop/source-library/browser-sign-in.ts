// browser-sign-in.ts — signing in to a source's site in a real browser's window, for a site whose own sign-in can't be
// passed in a window of Shiori Desktop (requests.md, Accounts; the owner, 2026-12-22): the Chrome (or Edge) installed
// here, started on a profile of its own, made empty for this one sign-in and deleted after it. The person signs in on
// the site's own page there, and passes whatever it asks of them. Once the cookies the source names are there, their
// values are handed to the caller (source-sign-in.js, which keeps them as it keeps pasted ones) and the window closes.
//
// Only that profile is ever read: the person's own browser, its cookies, history and accounts are never opened. The
// browser is asked for its cookies, and to open the source's home once the site's sign-in is made elsewhere (a site
// may set its own cookies only as it is visited), over the debugging port it was started with, on this machine alone.
// Nothing is done to a page: none is attached to, read, scripted, clicked or typed in, and the browser says of itself
// what it always says.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
// @ts-expect-error (it has no types of its own)
import WebSocket from 'ws';

export interface Browser { name: string; path: string }

/** The browser installed here to sign in with: Chrome, else Edge. Null where there is none. */
export function installedBrowser(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, there: (path: string) => boolean = existsSync): Browser | null {
  const CHROME = 'Google Chrome', EDGE = 'Microsoft Edge';
  const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((root): root is string => !!root);
  const places: Record<string, [string, string][]> = {
    win32: [...roots.map((root): [string, string] => [CHROME, `${root}\\Google\\Chrome\\Application\\chrome.exe`]), ...roots.map((root): [string, string] => [EDGE, `${root}\\Microsoft\\Edge\\Application\\msedge.exe`])],
    darwin: [[CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'], [EDGE, '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']],
    linux: [[CHROME, '/usr/bin/google-chrome'], [CHROME, '/usr/bin/google-chrome-stable'], ['Chromium', '/usr/bin/chromium'], [EDGE, '/usr/bin/microsoft-edge']],
  };
  const found = (places[platform] ?? []).find(([, path]) => there(path));
  return found ? { name: found[0], path: found[1] } : null;
}

interface Cookie { name: string; value: string; domain: string }
// What a site sets where nobody is signed in.
const NOBODY = new Set(['', '0', 'deleted']);
const under = (domain: string, of: string) => { const d = domain.replace(/^\./, '').toLowerCase(); return d === of || d.endsWith(`.${of}`); };

/**
 * What the profile's cookies say of the sign-in: the values of all of `names` on `domains`, or null; and whether one
 * of them is there on some other domain, so the site signed the person in elsewhere.
 */
export function signedIn(cookies: Cookie[], names: string[], domains: string[]): { values: Record<string, string> | null; elsewhere: boolean } {
  const real = cookies.filter((c) => names.includes(c.name) && !NOBODY.has(c.value));
  const own = new Map(real.filter((c) => domains.some((d) => under(c.domain, d))).map((c) => [c.name, c.value]));
  return { values: names.every((name) => own.has(name)) ? Object.fromEntries(own) : null, elsewhere: real.length > own.size };
}

// A port nothing here listens on now.
const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)); });
});
const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

// The browser's own end of its debugging port: one call at a time, each answered or refused.
async function connect(port: number, gone: () => boolean): Promise<{ call(method: string, params?: object): Promise<any>; close(): void }> {
  let address = '';
  for (const until = Date.now() + 20_000; !address;) {
    if (gone() || Date.now() > until) throw new Error('the browser didn\'t answer');
    address = await fetch(`http://127.0.0.1:${port}/json/version`).then(async (r) => ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl, () => '');
    if (!address) await wait(200);
  }
  const socket = new WebSocket(address);
  const waiting = new Map<number, { resolve(value: unknown): void; reject(why: Error): void }>();
  let last = 0;
  const drop = () => { for (const { reject } of waiting.values()) reject(new Error('the browser closed')); waiting.clear(); };
  socket.on('message', (data: unknown) => {
    const { id, result, error } = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string } };
    const asked = waiting.get(id ?? 0);
    if (!asked) return;
    waiting.delete(id!);
    if (error) asked.reject(new Error(error.message)); else asked.resolve(result);
  });
  socket.on('close', drop);
  await new Promise<void>((resolve, reject) => { socket.once('open', () => resolve()); socket.once('error', reject); });
  socket.on('error', drop);
  return {
    call: (method, params = {}) => new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) { reject(new Error('the browser closed')); return; }
      const id = ++last;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    }),
    close: () => socket.close(),
  };
}

const cleared = new Map<string, Promise<void>>();

export interface BrowserSignIn {
  /** The cookies' values by name once the person is signed in, or null where the window was closed first. Its profile is gone by then. */
  done: Promise<Record<string, string> | null>;
  /** Closes its window. */
  close(): void;
}

/**
 * Opens `page` in `browser`, on an empty profile made under `dir`, until every one of `names` is a cookie on
 * `domains`. `home` is opened once, in a tab of its own, where the site signed the person in on another domain.
 */
export function browserSignIn(o: { browser: Browser; dir: string; page: string; home: string; domains: string[]; names: string[]; every?: number; args?: string[] }): BrowserSignIn {
  let ended = false, stop = () => { ended = true; };
  const run = async () => {
    // (Before the first since the app started: what a sign-in its end cut short left there goes.)
    if (!cleared.has(o.dir)) cleared.set(o.dir, rm(o.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {}));
    await cleared.get(o.dir);
    await mkdir(o.dir, { recursive: true });
    const profile = await mkdtemp(join(o.dir, 'profile-'));
    let gone = false, failed = false;
    try {
      const port = await freePort();
      if (ended) return null;
      const child = spawn(o.browser.path, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check',
        // (Edge signs a new profile in to the computer's own Microsoft account by itself: this one stays nobody's.)
        '--disable-features=msImplicitSignin,msForceBrowserSignIn', ...(o.args ?? []), o.page], { stdio: 'ignore' });
      const left = new Promise<void>((resolve) => { child.once('exit', () => { gone = true; resolve(); }); child.once('error', () => { gone = failed = true; resolve(); }); });
      stop = () => { ended = true; child.kill(); };
      try {
        const browser = await connect(port, () => gone || ended);
        stop = () => { ended = true; browser.call('Browser.close').catch(() => child.kill()); };
        for (let visited = false; !gone && !ended;) {
          const { cookies } = await browser.call('Storage.getCookies') as { cookies: Cookie[] };
          const { values, elsewhere } = signedIn(cookies, o.names, o.domains);
          if (values) return values;
          if (elsewhere && !visited) { visited = true; await browser.call('Target.createTarget', { url: o.home }); }
          await Promise.race([left, wait(o.every ?? 1000)]);
        }
        return null;
      } catch (e) {
        if (ended || (gone && !failed)) return null;
        throw e;
      } finally {
        if (!gone) stop();
        await Promise.race([left, wait(5000)]);
        if (!gone) { child.kill(); await Promise.race([left, wait(2000)]); }
      }
    } finally {
      // (The browser's helpers let go of the profile a moment after its window has gone.)
      await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {});
    }
  };
  return { done: run(), close: () => stop() };
}
