// source-library.test.ts — the installed sources end to end, in a bare hidden Electron with a profile of its own
// (fixtures/source-library-main.ts): a page standing in for the runner page lists the sources, gets a port to a
// source's frame in the wall, runs the library's own Source over it (src/sources/), and one call of the source
// answers through the main process's sender, which a stand-in site on loopback answers. Cookies go with a request
// only where its host's rule says, and an answer to one with none sets none; the app's name where the rule says; a
// redirect is answered, never followed; the cap and stopping hold, stopping from the moment a request is handed
// over; a source that hangs is closed with its window, alone; and only the runner page is answered. The site's log
// is the truth of what was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { builtSite } from '../../build/built.mjs';
import { HANGS, manifest, writeIndex } from './fixtures/source-package.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));

async function pageScript(): Promise<string> {
  const bundle = await rolldown({ input: fileURLToPath(new URL('./fixtures/runner-page.ts', import.meta.url)), platform: 'browser' });
  try { return (await bundle.generate({ format: 'iife' })).output[0].code; } finally { await bundle.close(); }
}

interface Seen { method: string; path: string; cookie: string | null; agent: string | null; referer: string | null; origin: string | null; closed?: boolean }

test('a page standing in for the runner runs an installed source through the wall and the sender', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 120_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'shiori-source-library-test-'));
  const page = `<!doctype html><meta charset="utf-8"><body><script src="runner.js"></script>`;
  const script = await pageScript();
  const seen: Seen[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    const path = req.url ?? '/';
    if (path === '/runner.html' || path === '/other.html') { res.setHeader('content-type', 'text/html'); res.end(path === '/runner.html' ? page : '<!doctype html><p>another page'); return; }
    if (path === '/runner.js') { res.setHeader('content-type', 'text/javascript'); res.end(script); return; }
    const site = path.replace(/^\/site\//, '');
    const entry: Seen = { method: req.method!, path: site, cookie: req.headers.cookie ?? null, agent: req.headers['user-agent'] ?? null,
      referer: req.headers.referer ?? null, origin: req.headers.origin ?? null };
    seen.push(entry);
    req.on('close', () => { if (!res.writableFinished) entry.closed = true; });
    const item = /^api\.example\.org\/item\/(\w+)$/.exec(site);
    if (item) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ title: `Title of ${item[1]}` })); }
    else if (site === 'api.example.org/list/popular') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ items: [{ ref: 'one', title: 'One' }] })); }
    else if (site === 'www.example.org/set') { res.setHeader('set-cookie', 'kept=1; Path=/'); res.end('set'); }
    else if (site === 'example.org/set-plain') { res.setHeader('set-cookie', 'plain=1; Path=/'); res.end('set'); }
    else if (site === 'example.org/big') res.end('x'.repeat(3000));
    else if (site === 'example.org/moved') res.writeHead(302, { location: 'https://elsewhere.example.net/x' }).end();
    // (Not text: a text answer's head waits for enough of its body to tell what it is.)
    else if (site === 'example.org/slow') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.write('x'.repeat(100)); }
    else if (site === 'example.org/never' || site === 'example.org/never-gated') { /* no answer at all */ }
    else res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  let child: ChildProcess | undefined;
  try {
    const packages = join(temp, 'packages');
    writeIndex(packages, [{ manifest: manifest() }, { manifest: manifest({ id: 'hangs' }), script: HANGS },
      { manifest: manifest({ id: 'pages', pages: [{ name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] }] }) }]);
    const resultPath = join(temp, 'result.json');
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: join(temp, 'profile'), SHIORI_TEST_RESULT: resultPath,
      SHIORI_TEST_PACKAGES: packages, SHIORI_TEST_FRAME: join(builtSite(), 'source-frame'), SHIORI_TEST_SITE: `http://127.0.0.1:${port}` };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron, [fileURLToPath(new URL('./fixtures/source-library-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' });
    const deadline = Date.now() + 100_000;
    while (!existsSync(resultPath) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(resultPath), 'the fixture writes its result');
    const r = JSON.parse(await readFile(resultPath, 'utf8'));
    assert.equal(r.error, undefined);
    assert.deepEqual(r.listed, [['example', [], []], ['hangs', [], []], ['pages', ['files'], []]], 'a package whose pages run a page script it lacks can\'t run');

    // The library's Source over the port, its requests sent by the main process.
    assert.deepEqual(r.calls, ['derive', 'item', 'list', 'pages']);
    assert.deepEqual(r.item, { ref: 'one', title: 'Title of one', cover: 'https://img.cdn.example.net/one.png' });
    assert.deepEqual(r.list, { items: [{ ref: 'one', title: 'One' }], next: null });
    const asked = seen.filter((s) => s.path.startsWith('api.example.org/item/') || s.path.startsWith('api.example.org/list/'));
    assert.deepEqual(asked.map((s) => [s.method, s.path, s.agent, s.cookie]), [
      ['GET', 'api.example.org/item/one', 'Shiori/test', null], ['GET', 'api.example.org/list/popular', 'Shiori/test', null],
      ['GET', 'api.example.org/item/two', 'Shiori/test', null], ['GET', 'api.example.org/item/three', 'Shiori/test', null]]);

    // The hung source, closed alone.
    assert.deepEqual(r.whileHung, { ref: 'two', title: 'Title of two', cover: 'https://img.cdn.example.net/two.png' });
    assert.match(r.hung.refused, /closed/);
    assert.equal(r.afterHung.title, 'Title of three');
    assert.match(r.unavailable.refused, /no source that runs here/);
    assert.match(r.unknown.refused, /no source that runs here/);

    // Cookies only with the session, and none kept from an answer to a request with none.
    const at = (path: string) => seen.filter((s) => s.path === path);
    assert.equal(at('www.example.org/set')[0]!.cookie, null);
    assert.deepEqual(at('www.example.org/echo').map((s) => s.cookie), ['kept=1', 'kept=1']);
    assert.equal(at('example.org/set-plain')[0]!.cookie, null, 'a request with no session carries none, though the session holds one');
    // Whose name, and the declared referer and origin.
    const echo = at('www.example.org/echo')[0]!;
    assert.ok(echo.agent && !/Electron|shiori/i.test(echo.agent) && /Chrome\//.test(echo.agent), echo.agent ?? '');
    assert.deepEqual([echo.referer, echo.origin], [`http://127.0.0.1:${port}/site/www.example.org/`, `http://127.0.0.1:${port}`], 'the declared referer and origin, moved with the site');
    assert.equal(at('api.example.org/echo')[0]!.agent, 'Shiori/test');

    assert.equal(r.whole, 'x'.repeat(3000));
    assert.ok(r.heard, 'its progress was heard to the end');
    assert.deepEqual(r.over, { over: true });
    assert.deepEqual([r.moved.status, r.moved.headers.location, r.moved.body], [302, 'https://elsewhere.example.net/x', '']);
    assert.equal(at('elsewhere.example.net/x').length, 0, 'a redirect is never followed');
    assert.match(r.stopped.failed, /stopped/);
    assert.ok(at('example.org/slow')[0]!.closed, 'the transfer stopped');
    // Stopped before the head came: from the main process's number, and from the gate's sender.
    assert.match(r.stoppedEarly.refused, /stopped/);
    assert.match(r.gatedStopped.refused, /stopped/);
    assert.ok(at('example.org/never')[0]?.closed && at('example.org/never-gated')[0]?.closed, 'both requests let go');
    assert.match(r.numbered.refused, /a number of its own/);

    assert.match(r.elsewhere.refused, /not a host the source declares/);
    assert.match(r.private.refused, /resolves to a private address/);
    assert.match(r.notRunnable.refused, /no source that runs here/);
    assert.deepEqual(seen.filter((s) => /elsewhere|private|^example\.org\/$/.test(s.path)), [], 'nothing refused was sent');

    assert.match(r.other, /^refused: .*not available/);
    assert.equal(r.windows, 2, 'every frame\'s window closed with its frame: the runner\'s and the other page\'s are left');
    assert.equal(r.shown, 0, 'nothing shown');
  } finally {
    child?.kill();
    server.closeAllConnections();
    server.close();
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
