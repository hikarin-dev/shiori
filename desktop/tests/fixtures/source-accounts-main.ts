// source-accounts-main.ts — a bare, hidden Electron for source-accounts.test.ts: signing in to an installed source's
// site, wired as main.js wires it (source-sign-in.js over the installed packages, telling the installed sources'
// surface), beside the whole of the installed sources (the runner page running the site's built module, its site
// pages, its sender) on one session prepared as the sources' is; and signing in by pasting a cookie into the app's own
// window, a made-up value typed into it here. The sign-in window is made hidden here (a window the
// test makes, never one on the screen); the test's stand-in site is reached as the real one would be (this script's
// resolver rules, its certificate trusted by this session alone, the sender told its names resolve to an address set
// aside for documentation). A page standing in for the app's window asks through the preload, as the app does. What
// was found is written to SHIORI_TEST_RESULT.
import { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent } from 'electron';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pastedRestorer, prepareSession, signInHandlers, signInWindows } from '../../source-sign-in.js';
import { PASTED, pastedCookies } from '../../source-library/keys.ts';
import { askingInstalled } from '../../source-library/asking.ts';
import { readInstalled, type Installed } from '../../source-library/packages.ts';
import { onSession } from '../../source-library/sender.ts';
import { sitePages } from '../../source-library/site-pages.ts';
import { sourceLibrary } from '../../source-library/surface.ts';
import { WALL, wall } from '../../source-library/wall.ts';

const env = (name: string) => process.env[name]!;
const desktop = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', env('SHIORI_TEST_PROFILE'));
app.commandLine.appendSwitch('host-resolver-rules', ['example.org', '*.example.org', '*.example.net'].map((name) => `MAP ${name} 127.0.0.1:${env('SHIORI_TEST_SITE_PORT')}`).join(', '));
protocol.registerSchemesAsPrivileged([WALL]);
app.on('window-all-closed', () => {});

// The sign-in window as source-sign-in.js makes it, kept off the screen.
// (A constructor that answers the window it made: Electron counts no window of a subclass among its own.)
const Hidden = function (options: BrowserWindowConstructorOptions) { return new BrowserWindow({ ...options, show: false }); } as unknown as typeof BrowserWindow;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const app0 = env('SHIORI_TEST_APP');
  let result: Record<string, unknown> = {};
  try {
    const sources = session.fromPartition('persist:test-sources');
    prepareSession(sources);
    sources.setCertificateVerifyProc((_request, answer) => answer(0));
    // As main.js reads them: what was pasted put back on the session the first time a list holding its source is read.
    const store = pastedCookies(join(env('SHIORI_TEST_PROFILE'), PASTED), safeStorage);
    const restore = pastedRestorer({ session: sources, store });
    const installed = (): Promise<Installed[]> => readInstalled({ index: env('SHIORI_TEST_PACKAGES') }).then(restore);
    let runner: BrowserWindow | null = null;
    const library = sourceLibrary({
      ipc: ipcMain, isRunner: (contents) => contents === runner?.webContents, client: 'Shiori/test', installed,
      boot: () => readFile(join(env('SHIORI_TEST_FRAME'), 'boot.js'), 'utf8'),
      wall: () => wall({ session: session.fromPartition('test-wall'), BrowserWindow, dir: env('SHIORI_TEST_FRAME'), preload: join(desktop, 'source-relay-preload.cjs') }),
      network: () => ({ ...onSession(net as never, sources), resolve: async () => ['192.0.2.10'] }),
      pages: () => sitePages({ session: sources, BrowserWindow }),
    });
    const fromApp = (event: IpcMainInvokeEvent) => !!event.senderFrame?.url.startsWith(`${app0}/app/`);
    const signIns = signInHandlers({ fromApp, windows: () => signing });
    const signing = signInWindows({ sources: [], installed, changed: (id: string) => library.signed(id), session: sources, BrowserWindow: Hidden, pasted: store });
    ipcMain.handle('shiori:source-sign-in', signIns.signIn);
    ipcMain.handle('shiori:source-sign-out', signIns.signOut);
    const page = (path: string) => {
      const win = new BrowserWindow({ show: false, webPreferences: { preload: join(desktop, 'preload.cjs'), contextIsolation: true, sandbox: true } });
      return win.loadURL(`${app0}/${path}`).then(() => win);
    };
    askingInstalled({
      ipc: ipcMain, fromApp,
      runner: async () => {
        runner ??= await page('app/runner.html');
        for (let i = 0; i < 200 && !(await runner.webContents.executeJavaScript('!!window.served')); i++) await pause(50);
        return runner.webContents;
      },
      any: async () => (await installed()).some((p) => p.manifest && !p.unavailable.length),
    });
    ipcMain.on('shiori:config', (event) => { event.returnValue = { url: app0, token: 'test' }; });

    const one = await page('app/one.html');
    const call = (script: string) => one.webContents.executeJavaScript(script);
    const ask = (source: string, name: string, args: unknown[] = []) => call(`shioriDesktop.installed.call(${JSON.stringify(source)}, ${JSON.stringify(name)}, ${JSON.stringify(args)})`);
    const windows = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
    const at = (address: RegExp) => windows().filter((w) => address.test(w.webContents.getURL()));
    const signInOf = (id: string, out = false) => call(`shioriDesktop.${out ? 'sourceSignOut' : 'sourceSignIn'}(${JSON.stringify(id)}).then(() => 'answered', (e) => 'refused: ' + e.message)`);
    const cookies = async () => (await sources.cookies.get({})).map((c) => `${c.name}@${c.domain}`).sort();

    // Refused, and no window made: an address, a source not installed, a sign-in of another kind, and signing out of them.
    const before = windows().length;
    result.refused = await Promise.all([signInOf('https://www.example.org/login'), signInOf('nope'), signInOf('keyed'), signInOf('keyed', true), signInOf('nope', true)]);
    result.madeByRefused = windows().length - before;

    // Signed out: who is signed in, and what the site page sees.
    await sources.cookies.set({ url: 'https://img.cdn.example.net/', name: 'keep', value: '1', secure: true });
    result.whoBefore = await ask('acct', 'account');
    result.itemBefore = await ask('acct', 'item', ['x']);
    result.pagesBefore = at(/^https:\/\/www\.example\.org\/read/).length;

    // Signing in: the manifest's page in the window, hidden; once the site has set its cookie, the window is closed
    // as a person would close it, and the call answers.
    const signedIn = signInOf('acct');
    let login: BrowserWindow | undefined;
    for (let i = 0; i < 200 && !(login = at(/^https:\/\/www\.example\.org\/login/)[0]); i++) await pause(50);
    for (let i = 0; i < 200 && !(await sources.cookies.get({ name: 'sid' })).length; i++) await pause(50);
    result.login = login ? { url: login.webContents.getURL(), title: login.getTitle(), shown: login.isVisible() } : null;
    result.cookiesSignedIn = await cookies();
    result.pagesWhileSigning = at(/^https:\/\/www\.example\.org\/read/).length;
    login?.close();
    result.signedIn = await signedIn;
    await pause(300);
    result.pagesAfterSignIn = at(/^https:\/\/www\.example\.org\/read/).length;

    // Signed in: the runner page asks who, the site page and the sender carry the session.
    result.whoAfter = await ask('acct', 'account');
    result.itemAfter = await ask('acct', 'item', ['y']);
    result.pagesSignedIn = at(/^https:\/\/www\.example\.org\/read/).length;

    // Signing out: the source's domains' cookies alone, its site page closed, the next request signed out.
    result.signedOut = await signInOf('acct', true);
    await pause(300);
    result.cookiesSignedOut = await cookies();
    result.pagesAfterSignOut = at(/^https:\/\/www\.example\.org\/read/).length;
    result.whoSignedOut = await ask('acct', 'account');
    result.itemSignedOut = await ask('acct', 'item', ['z']);

    // Signing in by pasting: the app's own page, hidden; a made-up value typed into its one field and Keep pressed, as
    // the person would; it says it is kept, and it is closed as a person would close it.
    const pasting = signInOf('pasted');
    let paste: BrowserWindow | undefined;
    for (let i = 0; i < 200 && !(paste = at(/source-paste\.html/)[0]); i++) await pause(50);
    const inPaste = (script: string) => paste!.webContents.executeJavaScript(script);
    for (let i = 0; i < 200 && !(await inPaste('!!document.getElementById("cookie-0")')); i++) await pause(50);
    result.paste = { title: paste!.getTitle(), shown: paste!.isVisible(), url: paste!.webContents.getURL().replace(/^.*[\\/]/, ''),
      labels: await inPaste('[...document.querySelectorAll("#fields label")].map((l) => l.textContent)'),
      types: await inPaste('[...document.querySelectorAll("#fields input")].map((i) => i.type)') };
    await inPaste('document.getElementById("cookie-0").value = "s3cret"; document.getElementById("paste").requestSubmit();');
    for (let i = 0; i < 200 && (await inPaste('document.getElementById("kept").hidden')); i++) await pause(50);
    result.pasteSays = await inPaste('document.body.innerText');
    result.pasteField = await inPaste('document.getElementById("cookie-0").value');
    result.pastedCookies = (await sources.cookies.get({ name: 'sid' })).map((c) => ({ domain: c.domain, secure: c.secure, httpOnly: c.httpOnly, session: c.session }));
    result.pastedKept = await store.get('pasted');
    // Nothing in the profile holds the value as itself: the session's own store never has it, and where it's kept is
    // encrypted.
    await sources.cookies.flushStore();
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    result.holdingIt = files(env('SHIORI_TEST_PROFILE')).filter((file) => { try { return readFileSync(file).includes('s3cret'); } catch { return false; } }).map((file) => file.slice(env('SHIORI_TEST_PROFILE').length));
    result.keptIn = readdirSync(join(env('SHIORI_TEST_PROFILE'), PASTED));
    paste!.close();
    result.pasted = await pasting;
    await pause(300);
    result.whoPasted = await ask('pasted', 'account');
    result.itemPasted = await ask('pasted', 'item', ['p']);
    result.pastedOut = await signInOf('pasted', true);
    result.cookiesPastedOut = await cookies();
    result.keptAfter = readdirSync(join(env('SHIORI_TEST_PROFILE'), PASTED));
    result.whoPastedOut = await ask('pasted', 'account');
    result.shown = windows().filter((w) => w.isVisible()).length;
  } catch (e) {
    result = { ...result, error: String((e as Error)?.stack ?? e) };
  }
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify(result));
  app.exit(0);
});
