// source-installed-main.ts — a bare, hidden Electron for source-installed.test.ts: the installed sources wired as
// main.js wires them (the runner page's surface, source-library/surface.ts, and the app's pages' asking it,
// source-library/asking.ts), the network stood in for as source-library-main.ts does it (each request led to the
// test's stand-in site on loopback, names resolved by the test's own rules). The runner page runs the site's built
// module (assets/installed-sources.js); two pages standing in for the app's windows ask it at once, and a page that
// isn't the app's asks too. What they found is written to SHIORI_TEST_RESULT.
import { app, BrowserWindow, ipcMain, net, protocol, session, type IpcMainInvokeEvent } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSession } from '../../source-sign-in.js';
import { askingInstalled } from '../../source-library/asking.ts';
import { readInstalled } from '../../source-library/packages.ts';
import { onSession } from '../../source-library/sender.ts';
import { sitePages } from '../../source-library/site-pages.ts';
import { sourceLibrary } from '../../source-library/surface.ts';
import { WALL, wall } from '../../source-library/wall.ts';

const env = (name: string) => process.env[name]!;
const desktop = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', env('SHIORI_TEST_PROFILE'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP example.org 192.0.2.10, MAP *.example.org 192.0.2.10, MAP *.example.net 192.0.2.10');
protocol.registerSchemesAsPrivileged([WALL]);

app.whenReady().then(async () => {
  const site = env('SHIORI_TEST_SITE');
  let runner: BrowserWindow | null = null;
  const sources = session.fromPartition('test-sources');
  prepareSession(sources);
  const installed = () => readInstalled({ index: env('SHIORI_TEST_PACKAGES'), working: env('SHIORI_TEST_WORKING') });
  sourceLibrary({
    ipc: ipcMain, isRunner: (contents) => contents === runner?.webContents, client: 'Shiori/test', installed,
    pages: () => sitePages({ session: sources, BrowserWindow }),
    boot: () => readFile(join(env('SHIORI_TEST_FRAME'), 'boot.js'), 'utf8'),
    wall: () => wall({ session: session.fromPartition('test-wall'), BrowserWindow, dir: env('SHIORI_TEST_FRAME'), preload: join(desktop, 'source-relay-preload.cjs') }),
    network: () => {
      const real = onSession(net as never, sources);
      return { ...real, request: (o) => real.request({ ...o, url: o.url.replace(/^https:\/\/[^/]+/, (origin) => `${site}/site/${origin.slice(8)}`) }) };
    },
  });
  // The app's pages are those under /app/ (main.js: its server's address).
  const page = (path: string) => {
    const win = new BrowserWindow({ show: false, webPreferences: { preload: join(desktop, 'preload.cjs'), contextIsolation: true, sandbox: true } });
    return win.loadURL(`${site}/${path}`).then(() => win);
  };
  let opened = 0;
  const asking = askingInstalled({
    ipc: ipcMain, fromApp: (event: IpcMainInvokeEvent) => !!event.senderFrame?.url.startsWith(`${site}/app/`),
    runner: async () => {
      if (!runner) { opened++; runner = await page('app/runner.html'); }
      // (Ready once the built module serves: runner.js says so before the app is told the page is ready.)
      for (let i = 0; i < 200 && !(await runner.webContents.executeJavaScript('!!window.served')); i++) await new Promise((resolve) => setTimeout(resolve, 50));
      return runner.webContents;
    },
    any: async () => (await installed()).some((p) => p.manifest && !p.unavailable.length),
  });
  ipcMain.on('shiori:config', (event) => { event.returnValue = { url: site, token: 'test' }; });

  let result: Record<string, unknown>;
  try {
    const [one, two, other] = await Promise.all([page('app/one.html'), page('app/two.html'), page('other.html')]);
    const ask = (win: BrowserWindow, script: string) => win.webContents.executeJavaScript(script);
    result = {};
    result.sources = await ask(one, 'shioriDesktop.installed.sources()');
    // Both windows at once, two items each: one runner page, one frame, one pace.
    const items = (refs: string[]) => `Promise.all(${JSON.stringify(refs)}.map((ref) => shioriDesktop.installed.call('example', 'item', [ref])))`;
    [result.one, result.two] = await Promise.all([ask(one, items(['a', 'b'])), ask(two, items(['c', 'd']))]);
    result.cover = await ask(two, `shioriDesktop.installed.call('example', 'cover', ['"https://img.cdn.example.net/a.png"'])
      .then((r) => !r.ok ? r : ({ ok: r.ok, type: r.value.type, buffer: r.value.bytes instanceof ArrayBuffer, bytes: [...new Uint8Array(r.value.bytes)] }))`);
    // As the main process holds it, for the library's connection (server.js).
    result.held = await asking.call('example', 'cover', ['"https://img.cdn.example.net/a.png"'])
      .then((r) => (r.ok ? Object.prototype.toString.call((r.value as { bytes: unknown }).bytes) : r));
    result.missing = await ask(one, `shioriDesktop.installed.call('nope', 'item', ['x'])`);
    result.other = await ask(other, 'shioriDesktop.installed.sources().then(() => "answered", (e) => "refused: " + e.message)');
    result.opened = opened;
    const windows = BrowserWindow.getAllWindows();
    result.windows = windows.length;
    result.shown = windows.filter((w) => w.isVisible()).length;
  } catch (e) {
    result = { error: String((e as Error)?.stack ?? e) };
  }
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify(result));
  app.exit(0);
});
