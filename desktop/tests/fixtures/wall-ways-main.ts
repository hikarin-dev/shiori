// wall-ways-main.ts — a bare, hidden Electron for source-wall.test.ts: every way out (ways.ts) tried from a frame
// of its own, in the columns SHIORI_TEST_COLUMNS names:
//   control  a frame on an open session, with no policy, in an app without the wall's setting: what really
//            leaves in this Electron (run in an Electron of its own);
//   shut     the wall (wall.ts) with the frame put straight into the relay page, so with no policy and none of the
//            frame's boot: the session and the app's setting alone;
//   wall     the wall as shipped: the way is the source's script, run by wall().open() in the keeper's frame.
// The test's targets (on loopback, ports the OS picked) are its own; the network's log is written for it to read.
import { app, BrowserWindow, protocol, session, type WebContents } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realClock } from '../../../src/sources/clock.ts';
import { initFor } from '../../../src/sources/running.ts';
import { NO_HINTS, relayFiles, WALL, wall } from '../../source-library/wall.ts';
import { manifest } from './source-package.ts';
import { PRELUDE, WAYS, type Target } from './ways.ts';

const env = (name: string) => process.env[name]!;
const desktop = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', env('SHIORI_TEST_PROFILE'));
protocol.registerSchemesAsPrivileged([WALL]);
const COLUMNS = env('SHIORI_TEST_COLUMNS').split(',');
if (!COLUMNS.includes('control')) app.commandLine.appendSwitch(...NO_HINTS);
// (Every window is closed between batches, and the app stays.)
app.on('window-all-closed', () => {});

const BATCH = 12, HOLD = 2500;
const targets = JSON.parse(env('SHIORI_TEST_TARGETS')) as { port: number; tcp: Record<string, number>; udp: Record<string, number> };
const targetOf = (column: string, way: string): Target => ({
  url: `http://127.0.0.1:${targets.port}/w/${column}/${way}/`, host: `${way}.${column}.localhost`,
  tcp: targets.tcp[`${column}/${way}`] ?? 0, udp: targets.udp[`${column}/${way}`] ?? 0,
});
const probe = (column: string, way: (typeof WAYS)[number]) =>
  `${PRELUDE}\nglobalThis.ran = true;\ntry { (${way.code})(${JSON.stringify(targetOf(column, way.name))}, add); } catch {}\nglobalThis.source = () => ({});`;
// Whether a frame in the page ran its way.
const RAN = 'Array.from({ length: frames.length }, (_, i) => frames[i]).some((frame) => { try { return frame.ran === true; } catch { return false; } })';
// A frame put straight into a page: no sandbox, no policy, no boot.
const putIn = (contents: WebContents, script: string) => contents.executeJavaScript(`void document.body.append(Object.assign(document.createElement('iframe'),
  { srcdoc: ${JSON.stringify(`<!doctype html><meta charset="utf-8"><script>${script.replace(/<\/script/gi, '<\\/script')}</script>`)} }))`);

app.whenReady().then(async () => {
  const dir = env('SHIORI_TEST_FRAME');
  const boot = await readFile(join(dir, 'boot.js'), 'utf8');
  const init = initFor(manifest(), { clock: realClock });

  // The control: an open session (no proxy), popups let open hidden, nothing downloaded.
  const open = session.fromPartition('ways-control');
  await open.setProxy({ mode: 'direct' });
  open.protocol.handle(WALL.scheme, relayFiles(dir));
  open.on('will-download', (event) => event.preventDefault());
  const shut = session.fromPartition('ways-wall');
  // (The log is the network's, whichever session it is started on: every name looked up is in it.)
  const log = join(env('SHIORI_TEST_PROFILE'), 'net.json');
  await open.netLog.startLogging(log);
  const walled = wall({ session: shut, BrowserWindow, dir, preload: join(desktop, 'source-relay-preload.cjs') });

  let controls = 0;
  const failed: string[] = [];
  const columns: Record<string, (way: (typeof WAYS)[number]) => Promise<() => unknown>> = {
    async control(way) {
      const win = new BrowserWindow({ show: false, webPreferences: { session: open, sandbox: true, contextIsolation: true, disableDialogs: true, backgroundThrottling: false } });
      win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }));
      await win.loadURL(`${WALL.scheme}://control${++controls}/relay.html`);
      await putIn(win.webContents, probe('control', way));
      return () => win.destroy();
    },
    // (Its frame stays where it is, so that it ran is checked after its time.)
    async shut(way) {
      const opened = await walled.open({ boot, source: 'globalThis.source = () => ({});', init });
      await putIn(opened.contents, probe('shut', way));
      return async () => {
        if (!await opened.contents.executeJavaScript(RAN)) failed.push(`shut/${way.name}: it didn't run`);
        opened.close();
      };
    },
    async wall(way) {
      const opened = await walled.open({ boot, source: probe('wall', way), init });
      return opened.close;
    },
  };

  let shown = 0;
  const tries = COLUMNS.flatMap((column) => WAYS.map((way) => ({ column, way })));
  for (let at = 0; at < tries.length; at += BATCH) {
    const closes = await Promise.all(tries.slice(at, at + BATCH).map(({ column, way }) =>
      columns[column]!(way).catch((e: Error) => { failed.push(`${column}/${way.name}: ${e.message}`); return () => {}; })));
    await new Promise((resolve) => setTimeout(resolve, HOLD));
    shown += BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length;
    for (const close of closes) await close();
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  await open.netLog.stopLogging();
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify({ failed, shown, log }));
  app.exit(0);
});
