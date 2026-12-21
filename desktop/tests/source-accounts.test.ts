// source-accounts.test.ts — signing in to an installed source's site, in a bare hidden Electron with a profile of its
// own (fixtures/source-accounts-main.ts), against a stand-in site over https on loopback. The window opens the page
// the source's manifest names, and nothing else is opened for an address, a source not installed or a sign-in of
// another kind; what the site sets there is carried by the source's requests and seen by its site page; the runner
// page then answers who is signed in; signing out clears the source's domains' cookies and no other's, closes its site
// page, and the next request goes signed out. A source whose sign-in is by pasting its site's cookies gets the app's
// own window, a made-up value typed into it: kept as the site's own cookie, carried the same way, cleared the same way.
// The site's log is the truth of what was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtSite } from '../../build/built.mjs';
import { mockSite } from './fixtures/mock-site.ts';
import { PAGE, manifest, writeIndex } from './fixtures/source-package.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
// The site's own client on its reading page: what the page itself can read of the session.
const CLIENT = 'window.siteClient = { async pages(v) { return { items: [{ ref: "r-" + v, title: "Read " + v }], cookie: document.cookie }; } };';
// The source: who is signed in, by one request on the session; an item's title, what its site page saw.
const SCRIPT = `globalThis.source = (h) => ({
  async list() { return { items: [], next: null }; },
  async item(ref) { const got = await h.page('reader', 'pages', ref); return { ref, title: 'cookie:' + (got.pages.cookie || 'none') }; },
  async pages() { return []; },
  async account() { const a = await h.fetch('https://www.example.org/me', { as: 'json' }); return a.json.name ? { name: a.json.name } : null; },
  derive(kept) { return { ref: String(kept.ref), title: String(kept.title) }; },
});`;

interface Seen { host: string; path: string; cookie: string | null }

test('an installed source signed in to in Shiori Desktop\'s window, or by pasting its cookies into one, asked who is, and signed out', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 200_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'shiori-source-accounts-test-'));
  let built = '';
  const seen: Seen[] = [];
  let child: ChildProcess | undefined;
  let site: Awaited<ReturnType<typeof mockSite>> | undefined;
  const appServer = createServer((req, res) => {
    const path = req.url ?? '/';
    const own: Record<string, string> = {
      '/app/runner.html': `<!doctype html><meta charset="utf-8"><script type="module">
        const m = await import('/assets/installed-sources.js'); m.serve(); window.served = true;</script>`,
      '/app/one.html': '<!doctype html><p>one',
    };
    if (own[path]) { res.setHeader('content-type', 'text/html'); res.end(own[path]); return; }
    readFile(join(built, normalize(path))).then((body) => { res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream'); res.end(body); },
      () => res.writeHead(404).end());
  });
  try {
    built = builtSite();
    site = await mockSite((req, res) => {
      const host = String(req.headers.host).replace(/:\d+$/, ''), path = req.url ?? '/';
      seen.push({ host, path, cookie: req.headers.cookie ?? null });
      const page = (body: string) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><meta charset="utf-8"><title>Site</title><body>${body}`); };
      if (host !== 'www.example.org') res.writeHead(404).end();
      else if (path === '/login') { res.setHeader('set-cookie', 'sid=s3cret; Domain=example.org; Path=/; Secure; SameSite=Lax'); page('<p>Signed in'); }
      else if (path === '/me') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(/sid=s3cret/.test(req.headers.cookie ?? '') ? { name: 'reader' } : {})); }
      else if (path === '/read') page(`<script>${CLIENT}</script>`);
      else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    const appPort = (appServer.address() as { port: number }).port;
    const packages = join(temp, 'packages');
    writeIndex(packages, [
      { manifest: manifest({ id: 'acct', name: 'Accounts', auth: { kind: 'window', unlocks: ['adult'], page: 'https://www.example.org/login', cookies: ['example.org'] },
        pages: [{ name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] }] }), page: PAGE, script: SCRIPT },
      { manifest: manifest({ id: 'pasted', name: 'Pasted', auth: { kind: 'cookies', unlocks: ['all'], cookies: ['www.example.org'], asks: ['sid'] },
        pages: [{ name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] }] }), page: PAGE, script: SCRIPT },
      { manifest: manifest({ id: 'keyed', settings: [{ id: 'key', name: 'Key', kind: 'secret' }],
        auth: { kind: 'key', unlocks: ['archive'], key: { setting: 'key', header: 'x-key', on: ['api.example.org'] } } }) },
    ]);
    const resultPath = join(temp, 'result.json');
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: join(temp, 'profile'), SHIORI_TEST_RESULT: resultPath,
      SHIORI_TEST_SITE_PORT: String(site.port), SHIORI_TEST_APP: `http://127.0.0.1:${appPort}`, SHIORI_TEST_PACKAGES: packages, SHIORI_TEST_FRAME: join(built, 'source-frame') };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron, [fileURLToPath(new URL('./fixtures/source-accounts-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' });
    const deadline = Date.now() + 160_000;
    while (!existsSync(resultPath) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(resultPath), 'the fixture writes its result');
    const r = JSON.parse(await readFile(resultPath, 'utf8'));
    assert.equal(r.error, undefined);
    const me = () => seen.filter((s) => s.path === '/me').map((s) => s.cookie);
    const reads = () => seen.filter((s) => s.path === '/read').map((s) => s.cookie);

    // Refused, by id alone: an address, a source not installed, one whose sign-in is of another kind.
    assert.equal(r.refused.length, 5);
    for (const said of r.refused) assert.match(said, /^refused: .*refused: no sign-in/, said);
    assert.equal(r.madeByRefused, 0, 'no window made');
    assert.equal(seen.filter((s) => s.path === '/login').length, 1, 'the sign-in page asked once, by the one sign-in that opened');

    // Signed out at first.
    assert.deepEqual(r.whoBefore, { ok: true, value: null });
    assert.equal(r.itemBefore.ok && r.itemBefore.value.title, 'cookie:none');
    assert.equal(r.pagesBefore, 1);

    // The window: the manifest's page, its host for its title, not shown; what the site set kept on the session.
    assert.deepEqual(r.login, { url: 'https://www.example.org/login', title: 'www.example.org', shown: false });
    assert.deepEqual(r.cookiesSignedIn, ['keep@img.cdn.example.net', 'sid@.example.org']);
    assert.equal(r.signedIn, 'answered', 'closing the window answers');
    assert.equal(r.pagesWhileSigning, 1);
    assert.equal(r.pagesAfterSignIn, 0, 'its site page, opened signed out, closed once signed in');

    // Signed in: the runner page answers who, by a request that carried the session; the site page saw it too.
    assert.deepEqual(r.whoAfter, { ok: true, value: { name: 'reader' } });
    assert.equal(r.itemAfter.ok && r.itemAfter.value.title, 'cookie:sid=s3cret');
    assert.equal(r.pagesSignedIn, 1);
    assert.equal(me()[1], 'sid=s3cret', 'the sender carried it');
    assert.equal(reads()[1], 'sid=s3cret', 'the site page loaded with it');

    // Signed out: the source's domains' cookies gone, another's kept, its site page closed, the next requests without.
    assert.equal(r.signedOut, 'answered');
    assert.deepEqual(r.cookiesSignedOut, ['keep@img.cdn.example.net']);
    assert.equal(r.pagesAfterSignOut, 0);
    assert.deepEqual(r.whoSignedOut, { ok: true, value: null });
    assert.equal(r.itemSignedOut.ok && r.itemSignedOut.value.title, 'cookie:none');
    assert.deepEqual([me().slice(0, 3), reads().slice(0, 3)], [[null, 'sid=s3cret', null], [null, 'sid=s3cret', null]]);

    // By pasting: the app's own page with a password field named for the cookie, not shown; once kept it says so and
    // nothing more, its field emptied. The cookie is the site's own for its domain: https only, unseen by the site's
    // scripts, kept for a year. The sender and the site page's load carry it; the page's scripts can't read it.
    assert.deepEqual(r.paste, { title: 'www.example.org', shown: false, url: 'source-paste.html?names=sid&site=www.example.org', labels: ['sid'], types: ['password'] });
    assert.equal(r.pasteSays.trim().split(/\s+/).join(' '), 'Kept. Close');
    assert.equal(r.pasteField, '');
    assert.deepEqual(r.pastedCookies, [{ domain: '.www.example.org', secure: true, httpOnly: true, session: true }], 'ending with the session');
    assert.deepEqual(r.pastedKept, { sid: 's3cret' }, 'kept where keys are');
    assert.deepEqual(r.keptIn, ['pasted.cookies']);
    assert.deepEqual(r.holdingIt, [], 'nothing in the profile holds it as itself');
    assert.equal(r.pasted, 'answered');
    assert.deepEqual(r.whoPasted, { ok: true, value: { name: 'reader' } });
    assert.equal(r.itemPasted.ok && r.itemPasted.value.title, 'cookie:none');
    assert.equal(reads()[3], 'sid=s3cret', 'its site page loaded with it');
    assert.equal(r.pastedOut, 'answered');
    assert.deepEqual(r.cookiesPastedOut, ['keep@img.cdn.example.net']);
    assert.deepEqual(r.keptAfter, [], 'and forgotten');
    assert.deepEqual(r.whoPastedOut, { ok: true, value: null });
    assert.deepEqual(me().slice(3), ['sid=s3cret', null]);
    assert.equal(r.shown, 0, 'nothing shown');
  } finally {
    child?.kill();
    site?.server.closeAllConnections();
    site?.server.close();
    appServer.closeAllConnections();
    appServer.close();
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
