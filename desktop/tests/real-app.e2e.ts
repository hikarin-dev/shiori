// real-app.e2e.ts — the real Shiori Desktop (main.js, as `npm start` runs it) with an installed source in its working
// folder, driven over the DevTools protocol. Nothing of it is seen: fixtures/real-app-hidden.cjs, preloaded into its
// main process, keeps every window hidden and the tray, notifications and dialogs quiet; its data and library folders
// are the test's own, so its single-instance lock and its library are too. The source (fixtures/real-app-source.ts)
// needs no network: its pictures are bytes it carries. The app's built-in sources are turned off, and anything that
// tries to leave the computer meets a proxy that isn't there.
//
// Browse lists the source, unreleased, with its covers, its list, a search and an item. A chapter is read: its pages
// fetched by the runner page, stored under the template's keys and drawn by the reader; a page served in tiles is put
// back with h.arrange in the runner page, pixel for pixel. A work is downloaded from its view, its bar moving up to
// whole, the library's; a series' chapters one after another in its order. A download on the tasks page, stopped
// part-way, the app quit and started again: downloaded again, its first word where it stood. A series' chapters, one
// under way and one waiting, when the app ended: both taken up again by themselves at the next start. The sign-in line
// of a site signed in to in a window, on an item and in Settings (never opened). A page the app serves at its own
// address, in a headless Chrome: it lists the source and downloads through the app. Then the library folder holds it.
//
// It starts the real app, so the desktop suite leaves it out. Run it by name, after `npm run build` at the root:
//   cd desktop && node --test tests/real-app.e2e.ts        (with ELECTRON_RUN_AS_NODE unset)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { writeWorking } from './fixtures/source-package.ts';
import { ID, NAME, SERIES, TILE_H, TILE_W, WORKS, colourAt, manifest, script } from './fixtures/real-app-source.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));
const desktop = fileURLToPath(new URL('..', import.meta.url));
const hidden = fileURLToPath(new URL('./fixtures/real-app-hidden.cjs', import.meta.url));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// A port free now: `wanted`, else any.
const freePort = (wanted = 0) => new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject).listen(wanted, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});
// The app's server on a port of its own among the app's ports (a page in a browser knows it is the app's by them), the
// last free one: a running app of the person's takes the first.
async function appPort(): Promise<number> {
  for (let port = 47162; port >= 47153; port--) if (await freePort(port).catch(() => 0)) return port;
  throw new Error('every port of the app\'s is taken');
}
// `fn` run in `page` until it answers something true; that answer.
type Truthy<T> = Exclude<Awaited<T>, false | null | undefined | 0 | ''>;
async function until<T, A>(page: Page, fn: (arg: A) => T | Promise<T>, arg: A, { timeout = 20_000, what = 'a condition' } = {}): Promise<Truthy<T>> {
  const end = Date.now() + timeout;
  let last: unknown;
  while (Date.now() < end) {
    last = await page.evaluate(fn as never, arg as never).catch((e: Error) => `failed: ${e.message}`);
    if (last && !(typeof last === 'string' && last.startsWith('failed: '))) return last as Truthy<T>;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

interface Dirs { data: string; library: string; working: string; temp: string }
interface Started { child: ChildProcess; browser: Browser; page: Page; origin: string; quitFile: string; printed: string[] }
// What the preload said the app asked for, and every request that tried to leave the computer (and was stopped at the
// preload's dead proxy), over every start.
const said: Record<string, unknown>[] = [], left: string[] = [];

// The real app started hidden on the test's folders, on a debugging port of its own; its window's page once it shows
// the library.
async function start(dirs: Dirs): Promise<Started> {
  const debug = await freePort();
  const quitFile = join(dirs.temp, `quit-${debug}`);
  const env: Record<string, string | undefined> = { ...process.env, SHIORI_USER_DATA: dirs.data, SHIORI_LIBRARY_DIR: dirs.library,
    SHIORI_SOURCE_WORKING: dirs.working, SHIORI_HIDDEN_QUIT: quitFile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SHIORI_SOURCE_PACKAGES;
  const child = spawn(electron, [`--remote-debugging-port=${debug}`, '-r', hidden, desktop], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const printed: string[] = [];
  for (const stream of [child.stdout!, child.stderr!]) {
    stream.setEncoding('utf8');
    stream.on('data', (text: string) => {
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        if (line.startsWith('[hidden] ')) said.push(JSON.parse(line.slice(9)));
        if (/ERR_PROXY_CONNECTION_FAILED/.test(line)) left.push(line);
        printed.push(line);
        printed.splice(0, Math.max(0, printed.length - 200));
      }
    });
  }
  const started: Partial<Started> = { child, quitFile, printed };
  try {
    let browser: Browser | undefined;
    for (const end = Date.now() + 60_000; !browser && Date.now() < end && child.exitCode === null;) {
      browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debug}`, defaultViewport: null }).catch(() => undefined);
      if (!browser) await sleep(250);
    }
    assert.ok(browser, `the app is up (${printed.slice(-20).join('\n')})`);
    started.browser = browser;
    let page: Page | null | undefined;
    for (const end = Date.now() + 60_000; !page && Date.now() < end;) {
      page = await browser.targets().find((t) => t.type() === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/library/.test(t.url()))?.page();
      if (!page) await sleep(250);
    }
    assert.ok(page, `its window shows the library (${browser.targets().map((t) => t.url()).join(', ')})`);
    started.page = page;
    started.origin = new URL(page.url()).origin;
    return started as Started;
  } catch (e) {
    await end(started);
    throw e;
  }
}
// Quits the app as the tray's Quit does, and waits for it to end.
async function quit(app: Started): Promise<void> {
  const exited = new Promise((resolve) => app.child.once('exit', resolve));
  await app.browser.disconnect().catch(() => {});
  await writeFile(app.quitFile, '');
  const ended = await Promise.race([exited.then(() => true), sleep(40_000).then(() => false)]);
  assert.ok(ended, `the app quit (${app.printed.slice(-20).join('\n')})`);
}
// Ends the app's process and every process it started, by the id of the one started here.
async function end(app: Partial<Started>): Promise<void> {
  await app.browser?.disconnect().catch(() => {});
  const child = app.child;
  if (!child || child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  await Promise.race([exited, sleep(10_000)]);
}

// (What the test leaves in a page, and reads there: the page's own modules, app/js/api.js and platform.js, it imports.)
declare global { interface Window { __news: any[]; __shown: any[]; __watching: any } }
// Every word on the jobs channel about a download, from now on (in the page: __news).
const hear = (page: Page) => page.evaluate(async () => {
  window.__news = [];
  (await import(/* @vite-ignore */ '/app/js/platform.js' as string)).jobs.subscribe((e: any) => { if (e?.kind === 'download' && e.status) window.__news.push({ ...e }); });
});
const newsOf = (page: Page, gid: string) => page.evaluate((gid) => window.__news.filter((e) => e.gid === gid).map((e) => [e.status, e.done, e.total, e.skipped]), gid);
// What `selector` shows, each time it changes, from now on (in the page: __shown).
const watch = (page: Page, selector: string) => page.evaluate((selector) => {
  window.__shown = [];
  clearInterval(window.__watching);
  window.__watching = setInterval(() => {
    const el = document.querySelector(selector);
    const now = el ? [el.textContent, el.closest('.browse-job-bar')?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null] : null;
    if (JSON.stringify(now) !== JSON.stringify(window.__shown.at(-1))) window.__shown.push(now);
  }, 10);
}, selector);
// A question's button named `label` pressed, once it shows; the question's words.
// "All chapters" picked in a series' Download question.
async function pickAll(page: Page) {
  const at = '[data-notice="dialog"] [data-list="chapters"] [data-slot="select-trigger"]';
  await until(page, (at) => { const b = document.querySelector<HTMLButtonElement>(at); return !!b && !b.disabled && !b.hasAttribute('data-disabled'); }, at, { what: 'the chapters to pick from' });
  await page.click(at);
  await until(page, () => {
    const all = [...document.querySelectorAll<HTMLElement>('[data-slot="select-list"][data-open] [role="option"]')].find((o) => o.textContent?.startsWith('All chapters'));
    return !!all && (all.click(), true);
  }, null, { what: 'All chapters picked' });
}
const press = (page: Page, label: string) => until(page, (label) => {
  const box = document.querySelector('[role="dialog"], [role="alertdialog"]');
  const b = box && [...box.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
  return !!b && (b.click(), box.textContent);
}, label, { what: `the question's ${label}` });
// The gallery of `ref` once it holds `count` pages (any, with 0), by its id.
const galleryOf = (page: Page, ref: string, count = 0, timeout = 60_000) => until(page, async ([ref, id, count]) => {
  const { galleries, pages } = await import(/* @vite-ignore */ '/app/js/api.js' as string);
  const [found] = await galleries.findSource([ref], id);
  return found && (await pages.list(found.gid)).length >= count && String(found.gid);
}, [ref, ID, count] as const, { what: `${ref}'s gallery with ${count} pages`, timeout });
const storedOf = (page: Page, gid: string) => page.evaluate(async (gid) => {
  const { pages } = await import(/* @vite-ignore */ '/app/js/api.js' as string);
  return (await pages.list(gid)).map((p: any) => [p.pageNum, p.url]).sort((a: number[], b: number[]) => a[0]! - b[0]!);
}, gid);
// The app's built-in sources turned off in Settings' way (app/js/source-settings.js), before Browse is opened, so none
// of them asks its site for anything (and a request that tried would not leave: see the preload).
const builtInOff = (page: Page) => page.evaluate(async () => {
  const { SOURCES } = await import(/* @vite-ignore */ '/app/js/sources/registry.js' as string);
  localStorage.setItem('shiori:browseSourcesOff', JSON.stringify(SOURCES.map((s: { id: string }) => s.id)));
});
const item = async (page: Page, origin: string, ref: string) => {
  await page.goto(`${origin}/browse?source=${ID}&item=${ref}`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('.browse-item h1') && !!document.getElementById('browseDownload') && !(document.getElementById('browseDownload') as HTMLButtonElement).disabled,
    null, { what: `${ref}'s view` });
};

test('the real app, hidden: an installed source in its working folder listed, read, downloaded, stopped, taken up again after a restart, signed in to, and asked from a browser', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 600_000,
}, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'shiori-real-app-test-'));
  const dirs = { data: join(temp, 'data'), library: join(temp, 'library'), working: join(temp, 'working'), temp };
  let app: Started | undefined;
  let chrome: Browser | undefined;
  try {
    // The app takes its single-instance lock in the data folder it is given: only then is a start here never the
    // person's app (which a second start would bring forward, its own lock being the same).
    const main = await readFile(join(desktop, 'main.js'), 'utf8');
    assert.ok(main.indexOf("app.setPath('userData'") > 0 && main.indexOf("app.setPath('userData'") < main.indexOf('app.requestSingleInstanceLock()'), 'the data folder is set before the lock is taken');
    // Its own port, its own language, closed to other devices.
    await mkdir(dirs.data, { recursive: true });
    await writeFile(join(dirs.data, 'settings.json'), JSON.stringify({ port: await appPort(), lang: 'en', lan: false }));
    writeWorking(dirs.working, manifest(), script());
    app = await start(dirs);
    let { page, origin } = app;
    await builtInOff(page);

    // ── 1. Browse lists the working source, unreleased: its row with its covers, its list, a search, an item. ──
    const total = Object.keys(WORKS).length + Object.keys(SERIES).length;
    await page.goto(`${origin}/browse`, { waitUntil: 'load' });
    const row = await until(page, ([name, total]) => {
      const r = [...document.querySelectorAll('.browse-row')].find((r) => r.querySelector('.browse-row-title')?.textContent?.startsWith(name));
      const drawn = r && [...r.querySelectorAll('a.browse-card img[src^="blob:"]')].filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length;
      return drawn === total && r!.querySelector('.browse-row-title')!.textContent;
    }, [NAME, total] as const, { what: 'its row, with its covers' });
    assert.equal(row, `${NAME} (unreleased) · Popular`);
    await page.goto(`${origin}/browse?source=${ID}&list=popular`, { waitUntil: 'load' });
    await until(page, (total) => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === total, total, { what: 'its list' });
    await page.goto(`${origin}/browse`, { waitUntil: 'load' });
    await until(page, () => !!document.getElementById('browseSearch'), null, { what: 'the search field' });
    await page.type('#browseSearch', 'cats');
    await page.keyboard.press('Enter');
    await until(page, () => [...document.querySelectorAll('[data-searched] .browse-row a.browse-card')].some((c) => c.textContent?.includes('Series cats')), null, { what: 'the search' });
    await page.goto(`${origin}/browse?source=${ID}&item=s1`, { waitUntil: 'load' });
    await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'Series cats' && document.querySelectorAll('.browse-item li[data-ref]').length === 2, null, { what: 'an item' });

    // ── 2. Read: a chapter's pages fetched by the runner page, stored under the template's keys, drawn by the reader. ──
    await page.click('li[data-ref="s1-1"] button.browse-chapter');
    const chapter = await until(page, () => location.pathname === '/reader' && document.querySelectorAll('#stripView .page-wrap').length === 12 && new URLSearchParams(location.search).get('g'),
      null, { what: 'the reader, 12 pages' });
    await until(page, () => (document.querySelector('#stripView .page-wrap[data-page="1"] img') as HTMLImageElement | null)?.naturalWidth! > 0, null, { what: 'page 1 drawn' });
    const read = await storedOf(page, chapter);
    assert.ok(read.length >= 1, 'pages stored');
    assert.deepEqual(read, read.map(([n]: [number]) => [n, `${ID}://s1-1/${n}.png`]), 'under the template\'s keys');
    assert.ok(app.browser.targets().some((t) => t.url() === `${origin}/app/runner.html`), 'the runner page is up');

    // A picture served in tiles, put back with h.arrange in the runner page: stored as the original, pixel for pixel.
    await item(page, origin, 'tiles');
    await page.click('#browseDownload');
    const tiles = await galleryOf(page, 'tiles', 1);
    const stored = await page.evaluate(async (gid) => {
      const { pages } = await import(/* @vite-ignore */ '/app/js/api.js' as string);
      const blob = await pages.blob(gid, 1), bytes = new Uint8Array(await blob.arrayBuffer());
      const bitmap = await createImageBitmap(blob);
      const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      g.drawImage(bitmap, 0, 0);
      return { key: (await pages.list(gid))[0].url, riff: String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 12)),
        size: [bitmap.width, bitmap.height], pixels: [...g.getImageData(0, 0, bitmap.width, bitmap.height).data] };
    }, tiles);
    assert.equal(stored.key, `${ID}://tiles/1.webp`);
    assert.equal(stored.riff, 'RIFFWEBP');
    assert.deepEqual(stored.size, [TILE_W, TILE_H]);
    let wrong = 0;
    for (let y = 0; y < TILE_H; y++) for (let x = 0; x < TILE_W; x++) {
      if (JSON.stringify(stored.pixels.slice((y * TILE_W + x) * 4, (y * TILE_W + x) * 4 + 4)) !== JSON.stringify([...colourAt(x, y), 255])) wrong++;
    }
    assert.equal(wrong, 0, 'every pixel the original\'s');

    // ── 3. Download from the item's view: the bar moving up to whole; the library's, whole (the tasks page: in 4). ──
    await item(page, origin, 'w1');
    await hear(page);
    await watch(page, '.browse-item-job .browse-job');
    await page.click('#browseDownload');
    const w1 = await galleryOf(page, 'w1', 12);
    await until(page, (gid) => window.__news.some((e) => e.gid === gid && e.status === 'done'), w1, { what: 'w1 done' });
    const shown = (await page.evaluate(() => window.__shown)).flatMap((s: any) => (s ? [s] : []))
      .map(([words, now]: [string, string]) => [Number(words.match(/^(\d+) \/ 12/)?.[1] ?? NaN), Number(now)]).filter(([n]: number[]) => !Number.isNaN(n));
    const counts = [...new Set(shown.map(([n]: number[]) => n))] as number[];
    assert.ok(counts.filter((n) => n > 0 && n < 12).length >= 4, `the numbers move (${counts})`);
    assert.deepEqual(counts, counts.toSorted((a, b) => a - b), 'never back');
    assert.deepEqual((await newsOf(page, w1)).at(-1), ['done', 12, 12, 0]);
    assert.deepEqual(await storedOf(page, w1), Array.from({ length: 12 }, (_, i) => [i + 1, `${ID}://w1/${i + 1}.png`]));
    assert.deepEqual(await page.evaluate(async (gid) => { const { galleries, meta } = await import(/* @vite-ignore */ '/app/js/api.js' as string); return [!!(await galleries.get(gid)).temp, (await meta.get(gid)).numPages]; }, w1),
      [false, 12], 'the library\'s, with its page count');

    // A series' chapters, all chosen: each the library's, downloaded in the series' order, one after another.
    await item(page, origin, 's2');
    await hear(page);
    await page.click('#browseDownload');
    await pickAll(page);
    assert.match(await press(page, 'Download'), /To download: 3/);
    assert.match(await press(page, 'Download'), /Download all chapters\?/);
    const chapters = [await galleryOf(page, 's2-1', 5), await galleryOf(page, 's2-2', 5), await galleryOf(page, 's2-3', 5)];
    const order = await until(page, (gids) => {
      const at = (gid: string, status: string) => window.__news.findIndex((e) => e.gid === gid && e.status === status);
      return gids.every((gid) => at(gid, 'done') >= 0) && gids.map((gid) => [at(gid, 'progress'), at(gid, 'done')]);
    }, chapters, { what: 'every chapter done' });
    for (let i = 1; i < order.length; i++) assert.ok(order[i]![0]! > order[i - 1]![1]!, `each chapter after the one before it (${JSON.stringify(order)})`);
    assert.deepEqual(await page.evaluate(async (gids) => {
      const { series } = await import(/* @vite-ignore */ '/app/js/api.js' as string);
      return (await series.resolve(gids[0])).chapters.map((c: any) => String(c.id)).filter((id: string) => gids.includes(id));
    }, chapters), chapters, 'one series, in order');

    // ── 4. A download running, on the tasks page; stopped part-way from its view; the app quit and started again;
    // downloaded again from where it stood. ──
    await item(page, origin, 'w2');
    await page.click('#browseDownload');
    const w2 = await galleryOf(page, 'w2', 1);
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await until(page, () => [...document.querySelectorAll('#tkList [data-key]')].some((r) => r.querySelector('.tk-title')?.textContent === 'Work two'
      && r.querySelector('.tk-kind')?.getAttribute('data-kind') === 'download' && /\d+ \/ 20/.test(r.querySelector('.tk-label')?.textContent ?? '')), null, { what: 'its row on the tasks page' });
    await item(page, origin, 'w2');
    await hear(page);
    await until(page, () => document.getElementById('browseDownload')!.classList.contains('cancelling'), null, { what: 'its Stop' });
    await page.click('#browseDownload');
    const kept = await until(page, async (gid) => {
      const { pages } = await import(/* @vite-ignore */ '/app/js/api.js' as string);
      return window.__news.some((e) => e.gid === gid && e.status === 'cancelled') && (await pages.list(gid)).length;
    }, w2, { what: 'w2 stopped' });
    assert.ok(kept >= 1 && kept < 20, `stopped part-way (${kept})`);
    await sleep(1000);
    assert.equal((await storedOf(page, w2)).length, kept, 'nothing stored after it ended');
    await quit(app);
    app = await start(dirs);
    ({ page, origin } = app);
    assert.equal((await storedOf(page, w2)).length, kept, 'what it stored, kept');
    await item(page, origin, 'w2');
    await hear(page);
    await page.click('#browseDownload');
    await galleryOf(page, 'w2', 20);
    const again = await until(page, (gid) => { const news = window.__news.filter((e) => e.gid === gid); return news.at(-1)?.status === 'done' && news.map((e) => [e.status, e.done, e.skipped]); }, w2, { what: 'w2 done' });
    assert.deepEqual(again.find(([status]: any[]) => status === 'progress'), ['progress', kept, kept], `its first word where it stood (${JSON.stringify(again)})`);
    assert.deepEqual(again.at(-1), ['done', 20, kept]);

    // A series' two chapters, the first under way and the next waiting for it, when the app ended (as when Windows
    // shuts down): both taken up again by themselves when it starts again.
    await item(page, origin, 's3');
    await page.click('#browseDownload');
    await pickAll(page);
    assert.match(await press(page, 'Download'), /To download: 2/);
    await press(page, 'Download');
    const [first, next] = [await galleryOf(page, 's3-1', 2), await galleryOf(page, 's3-2')];
    await until(page, () => document.querySelector('li[data-ref="s3-2"] .browse-job')?.textContent === 'Waiting for the download before it…', null, { what: 'the next waiting' });
    assert.ok((await storedOf(page, first)).length < 8 && (await storedOf(page, next)).length === 0, 'the first under way, the next waiting');
    await end(app);
    app = await start(dirs);
    ({ page, origin } = app);
    await galleryOf(page, 's3-1', 8, 120_000);
    await galleryOf(page, 's3-2', 8, 120_000);
    for (const [gid, ref] of [[first, 's3-1'], [next, 's3-2']]) {
      assert.deepEqual(await storedOf(page, gid), Array.from({ length: 8 }, (_, i) => [i + 1, `${ID}://${ref}/${i + 1}.png`]), `${ref} whole, by itself`);
    }

    // ── 5. Its site signs in in a window: the sign-in line on an item that needs it, and in Settings (not opened here). ──
    await page.goto(`${origin}/browse?source=${ID}&item=locked`, { waitUntil: 'load' });
    await until(page, () => !!document.querySelector('.browse-item .browse-asked[data-action="sign-in"]'), null, { what: 'the sign-in line' });
    assert.match(await page.$eval('.browse-item .browse-info', (e) => e.textContent ?? ''), /Sign-in required\.\s*Sign in/);
    await page.goto(`${origin}/settings`, { waitUntil: 'load' });
    await until(page, () => {
      const p = document.getElementById('panelBrowse');
      if (p && !p.classList.contains('active')) document.getElementById('navBrowse')?.click();
      return !!p?.classList.contains('active');
    }, null, { what: 'Settings → Browse' });
    const signIn = await until(page, (id) => {
      const r = document.querySelector(`#browseSources [data-source="${id}"]`);
      return r && { name: r.textContent, action: r.querySelector('[data-slot="sign-in"] button')?.getAttribute('data-action') ?? null };
    }, ID, { what: 'its row in Settings' });
    assert.equal(signIn.action, 'sign-in');

    // ── 6. A page the app serves at its own address, in a browser: it lists the source and downloads through the app. ──
    const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => p && existsSync(p));
    if (!chromePath) t.diagnostic('no Chrome (set CHROME_PATH): a page at the app\'s address is not tried');
    else {
      chrome = await puppeteer.launch({ executablePath: chromePath, headless: true, userDataDir: join(temp, 'chrome'),
        args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', '--proxy-server=http://127.0.0.1:9'] });
      const there = await chrome.newPage();
      await there.goto(`${origin}/library`, { waitUntil: 'load' });
      await builtInOff(there);
      await there.goto(`${origin}/browse`, { waitUntil: 'load' });
      await until(there, (name) => [...document.querySelectorAll('.browse-row-title')].some((e) => e.textContent?.startsWith(name)), NAME, { what: 'its row, in the browser' });
      await item(there, origin, 'w4');
      await there.click('#browseDownload');
      const w4 = await galleryOf(there, 'w4', 6);
      assert.equal((await storedOf(page, w4)).length, 6, 'in the app\'s library');
    }

    assert.deepEqual(said.filter((s) => s.what === 'dialog' || s.what === 'notification' || s.what === 'shell'), [], 'no dialog, notification or other program asked for');
    await quit(app);
    // (Settings shows every source's icon: each built-in source asks its site for its own, turned off or not. Those are
    // the only requests that tried to leave, and none left.)
    assert.deepEqual(left.filter((line) => !line.includes("'shiori:source-fetch'")), [], 'nothing but a built-in source\'s request tried to leave the computer');
    t.diagnostic(`a built-in source's request stopped at the dead proxy: ${left.length}`);
    // The library folder holds what was downloaded whole, as files, once the app has quit.
    const images = async (dir: string) => (await readdir(join(dirs.library, dir, 'images')).catch(() => [])).filter((f) => /^\d{4}\.png$/.test(f)).length;
    assert.deepEqual(await Promise.all(['Work one', 'Work two', 'Work four', ...[1, 2, 3].map((n) => `Series two/Series two Ch. 00${n}`),
      ...[1, 2].map((n) => `Series three/Series three Ch. 00${n}`)].map(images)), [12, 20, 6, 5, 5, 5, 8, 8]);
  } finally {
    await chrome?.close().catch(() => {});
    if (app) await end(app);
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
