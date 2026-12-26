// source-pages-main.ts — a bare, hidden Electron for source-pages.test.ts: the installed sources' site pages
// (source-library/site-pages.ts) on a session prepared as the sources' is, beside the sender on that same session, and
// the whole of the installed sources wired as main.js wires them, the runner page running the site's built module.
// The test's stand-in site is reached as the real one would be: its names lead to it on loopback (this script's
// resolver rules), its certificate is trusted by this test's session alone, and the sender is told those names
// resolve to an address set aside for documentation (so it lets them through). The site pages' clock is this
// script's own, moved on by hand, so a time limit or an unused page's closing needs no waiting. What was found is
// written to SHIORI_TEST_RESULT.
import { app, BrowserWindow, ipcMain, net, protocol, session, type IpcMainInvokeEvent } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Clock } from '../../../src/sources/clock.ts';
import { declaredHosts } from '../../../src/sources/hosts.ts';
import type { Json } from '../../../src/sources/types.ts';
import { prepareSession } from '../../source-sign-in.js';
import { askingInstalled } from '../../source-library/asking.ts';
import { readInstalled } from '../../source-library/packages.ts';
import { onSession, sender, type Asked } from '../../source-library/sender.ts';
import { EXCHANGE, IDLE, LOAD, sitePages, type PagedSource } from '../../source-library/site-pages.ts';
import { sourceLibrary } from '../../source-library/surface.ts';
import { WALL, wall } from '../../source-library/wall.ts';

const env = (name: string) => process.env[name]!;
const desktop = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', env('SHIORI_TEST_PROFILE'));
app.commandLine.appendSwitch('host-resolver-rules', ['example.org', '*.example.org', '*.example.net'].map((name) => `MAP ${name} 127.0.0.1:${env('SHIORI_TEST_SITE_PORT')}`).join(', '));
protocol.registerSchemesAsPrivileged([WALL]);
app.on('window-all-closed', () => {});

// A clock whose waits end only when it is moved on.
function handClock() {
  let moved = 0;
  const waits = new Set<{ at: number; fire(): void }>();
  const clock: Clock = {
    now: () => Date.now() + moved,
    random: () => 0,
    wait(ms) {
      let entry!: { at: number; fire(): void };
      const done = new Promise<void>((resolve) => { entry = { at: moved + ms, fire: resolve }; });
      waits.add(entry);
      return { done, cancel: () => { waits.delete(entry); } };
    },
  };
  const move = (ms: number) => { moved += ms; for (const w of [...waits]) if (w.at <= moved) { waits.delete(w); w.fire(); } };
  return { clock, move };
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const app0 = env('SHIORI_TEST_APP');
  let result: Record<string, unknown> = {};
  try {
    const sources = session.fromPartition('test-sources');
    prepareSession(sources);
    sources.setCertificateVerifyProc((_request, answer) => answer(0));
    const hand = handClock();
    const pages = sitePages({ session: sources, BrowserWindow, clock: hand.clock });
    const network = { ...onSession(net as never, sources), resolve: async () => ['192.0.2.10'] };
    const made: BrowserWindow[] = [];
    app.on('browser-window-created', (_event, win) => made.push(win));
    const onSite = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && /^https:\/\/www\.example\.org\//.test(w.webContents.getURL()));

    // ── The site pages, asked directly ──
    const manifest = JSON.parse(env('SHIORI_TEST_MANIFEST'));
    const source: PagedSource = { id: 'pages', manifest, page: env('SHIORI_TEST_PAGE') };
    const ask = (name: string, value: Json) => pages.ask(source, name, 'pages', value);
    // The sender, on the same session: a cookie set for its request, then what the page and its script set.
    const send = sender({ ...network, client: 'Shiori/test', hostsOf: async () => declaredHosts(manifest.hosts) });
    const get = async (path: string) => {
      const asked: Asked = { method: 'GET', url: `https://www.example.org${path}`, headers: {}, session: true, as: 'browser', cache: false,
        referer: 'https://www.example.org/', origin: 'https://www.example.org' };
      const incoming = await send.send('pages', asked, new AbortController().signal);
      return new TextDecoder().decode(await incoming.read(10_000));
    };
    await get('/set');
    [result.early, result.late] = await Promise.all([ask('early', 'one'), ask('late', 'two')]);
    result.echo = await get('/echo');
    result.seen = await Promise.all(onSite().map((w) => w.webContents.executeJavaScript('window.seen')));
    result.windowsAfterTwo = onSite().length;

    result.locked = await ask('early', 'locked');
    result.thrown = await ask('early', 'throw');
    result.unlisted = await pages.ask(source, 'early', 'other', null);
    result.waited = await ask('waiting', 'wait');

    // A page that tries to go elsewhere, open a window and load what it may not.
    const before = made.length;
    result.wander = await ask('wander', 'w');
    await pause(1500);
    result.wandered = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => w.webContents.getURL()).filter((u) => /wander|elsewhere|other/.test(u));
    result.madeByWander = made.length - before;
    result.away = await ask('away', 'a');
    result.missing = await ask('missing', 'm');
    result.warned = await ask('warned', 'w');
    // Pages that earn a pass: one whose check never clears, one that isn't there, and one that earns none.
    const had = BrowserWindow.getAllWindows().length;
    const stuck = pages.pass(source, 'stuck');
    await pause(1000);
    hand.move(LOAD);
    result.stuck = await stuck;
    result.gone = await pages.pass(source, 'gone');
    result.notOne = await pages.pass(source, 'early');
    result.leftByPasses = BrowserWindow.getAllWindows().length - had;
    // A page that doesn't load in time, and an exchange that isn't answered in time.
    const slow = ask('slow', 's');
    await pause(500);
    hand.move(LOAD);
    result.slow = await slow;
    const open = onSite().length;
    const hung = ask('early', 'hang');
    await pause(500);
    hand.move(EXCHANGE);
    result.hung = await hung;
    await pause(300);
    result.closedByHang = open - onSite().length;
    // Unused for IDLE, a page is closed, and opened again by the next exchange.
    const count = made.length;
    result.again = await ask('late', 'again');
    result.madeForAgain = made.length - count;
    hand.move(IDLE);
    await pause(300);
    result.afterIdle = onSite().length;
    result.reopened = await ask('late', 'after');
    result.madeAfterIdle = made.length - count;
    // The site's page, left with a service worker, closed and opened again.
    const first = await ask('worker', 'one');
    hand.move(IDLE);
    await pause(300);
    result.worker = [first, await ask('worker', 'two')];
    pages.close('pages');
    await pause(300);
    result.afterClose = onSite().length;

    // ── Through the runner page: the real Source, gate and surface ──
    const installed = () => readInstalled({ index: env('SHIORI_TEST_PACKAGES') });
    let runner: BrowserWindow | null = null;
    sourceLibrary({
      ipc: ipcMain, isRunner: (contents) => contents === runner?.webContents, client: 'Shiori/test', installed,
      boot: () => readFile(join(env('SHIORI_TEST_FRAME'), 'boot.js'), 'utf8'),
      wall: () => wall({ session: session.fromPartition('test-wall'), BrowserWindow, dir: env('SHIORI_TEST_FRAME'), preload: join(desktop, 'source-relay-preload.cjs') }),
      network: () => network,
      pages: () => pages,
    });
    const page = (path: string) => {
      const win = new BrowserWindow({ show: false, webPreferences: { preload: join(desktop, 'preload.cjs'), contextIsolation: true, sandbox: true } });
      return win.loadURL(`${app0}/${path}`).then(() => win);
    };
    const served = async () => {
      for (let i = 0; i < 200 && !(await runner!.webContents.executeJavaScript('!!window.served')); i++) await pause(50);
      return runner!.webContents;
    };
    askingInstalled({
      ipc: ipcMain, fromApp: (event: IpcMainInvokeEvent) => !!event.senderFrame?.url.startsWith(`${app0}/app/`),
      runner: async () => { runner ??= await page('app/runner.html'); return served(); },
      any: async () => (await installed()).some((p) => p.manifest && !p.unavailable.length),
    });
    ipcMain.on('shiori:config', (event) => { event.returnValue = { url: app0, token: 'test' }; });
    const one = await page('app/one.html');
    const call = (script: string) => one.webContents.executeJavaScript(script);
    result.listed = (await installed()).map((p) => [p.id, p.unavailable.map((r) => r.why), p.unavailable.map((r) => r.says)]);
    result.sources = await call('shioriDesktop.installed.sources()');
    result.list = await call(`shioriDesktop.installed.call('reading', 'list', ['popular', null])`);
    result.passing = await call(`shioriDesktop.installed.call('passing', 'list', ['popular', null])`);
    result.item = await call(`shioriDesktop.installed.call('earning', 'item', ['x'])`);
    result.checked = await call(`shioriDesktop.installed.call('checked', 'item', ['x'])`);
    result.runnerPages = onSite().length;
    // The runner page goes, and its sources' frames with it: their site pages close.
    await runner!.webContents.loadURL(`${app0}/other.html`);
    await pause(500);
    result.afterRunner = onSite().length;
    result.shown = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible()).length;
  } catch (e) {
    result = { ...result, error: String((e as Error)?.stack ?? e) };
  }
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify(result));
  app.exit(0);
});
