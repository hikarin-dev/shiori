// source-library-main.ts — a bare, hidden Electron for source-library.test.ts: the installed sources' surface wired as
// main.js wires it (the wall, the packages, the sender on a session prepared as the sources' is), with two pieces of
// the network stood in for: each request's address is led to the test's stand-in site on loopback, and names are
// resolved by rules of the test's own (so nothing is looked up). A page standing in for the runner runs the
// scenario; a second page, not the runner, asks too. What they found is written to SHIORI_TEST_RESULT.
import { app, BrowserWindow, ipcMain, net, protocol, session } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSession } from '../../source-sign-in.js';
import { readInstalled } from '../../source-library/packages.ts';
import { onSession } from '../../source-library/sender.ts';
import { sitePages } from '../../source-library/site-pages.ts';
import { sourceLibrary } from '../../source-library/surface.ts';
import { WALL, wall } from '../../source-library/wall.ts';

const env = (name: string) => process.env[name]!;
const desktop = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', env('SHIORI_TEST_PROFILE'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP private.example.org 10.0.0.1, MAP example.org 192.0.2.10, MAP *.example.org 192.0.2.10, MAP *.example.net 192.0.2.10');
protocol.registerSchemesAsPrivileged([WALL]);

app.whenReady().then(async () => {
  const site = env('SHIORI_TEST_SITE');
  let runner: BrowserWindow | null = null;
  const sources = session.fromPartition('test-sources');
  prepareSession(sources);
  sourceLibrary({
    ipc: ipcMain, isRunner: (contents) => contents === runner?.webContents, client: 'Shiori/test',
    installed: () => readInstalled({ index: env('SHIORI_TEST_PACKAGES') }),
    pages: () => sitePages({ session: sources, BrowserWindow }),
    boot: () => readFile(join(env('SHIORI_TEST_FRAME'), 'boot.js'), 'utf8'),
    wall: () => wall({ session: session.fromPartition('test-wall'), BrowserWindow, dir: env('SHIORI_TEST_FRAME'), preload: join(desktop, 'source-relay-preload.cjs') }),
    // The site moved to loopback whole: its addresses, and the referer and origin sent to it (else a request with
    // its own site's origin would go to another site, and be sent no cookies).
    network: () => {
      const real = onSession(net as never, sources);
      const moved = (address: string) => address.replace(/^https:\/\/[^/]+/, (origin) => `${site}/site/${origin.slice(8)}`);
      return { ...real, request: (o) => {
        const request = real.request({ ...o, url: moved(o.url) });
        const setHeader = request.setHeader.bind(request);
        request.setHeader = (name, value) => setHeader(name, name === 'origin' ? site : name === 'referer' ? moved(value) : value);
        return request;
      } };
    },
  });
  ipcMain.on('shiori:config', (event) => { event.returnValue = { url: site, token: 'test' }; });

  const page = (path: string) => {
    const win = new BrowserWindow({ show: false, webPreferences: { preload: join(desktop, 'preload.cjs'), contextIsolation: true, sandbox: true } });
    return win.loadURL(`${site}/${path}`).then(() => win);
  };
  let result: Record<string, unknown>;
  try {
    runner = await page('runner.html');
    const other = await page('other.html');
    result = await runner.webContents.executeJavaScript('scenario()') as Record<string, unknown>;
    result.other = await other.webContents.executeJavaScript('shioriDesktop.sources.list().then(() => "answered", (e) => "refused: " + e.message)');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const windows = BrowserWindow.getAllWindows();
    result.windows = windows.length;
    result.shown = windows.filter((w) => w.isVisible()).length;
  } catch (e) {
    result = { error: String((e as Error)?.stack ?? e) };
  }
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify(result));
  app.exit(0);
});
