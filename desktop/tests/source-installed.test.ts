// source-installed.test.ts — the installed sources as the app's windows ask them, in a bare hidden Electron with a
// profile of its own (fixtures/source-installed-main.ts): the runner page runs the site's built module, two pages
// standing in for the app's windows ask it at once through the main process, and the answers come through the real
// Source, wall and sender from a stand-in site on loopback. One runner page and one frame serve both, and one budget
// holds the source's pace across them; a cover comes as bytes; a page that isn't the app's is refused. The site's log
// is the truth of what was sent and when.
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
import { manifest, writeIndex, writeWorking } from './fixtures/source-package.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

test('two app windows ask one runner page, which runs an installed source at one pace for both', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 120_000,
}, async () => {
  const built = builtSite();
  const temp = await mkdtemp(join(tmpdir(), 'shiori-source-installed-test-'));
  const pages: Record<string, string> = {
    '/app/runner.html': `<!doctype html><meta charset="utf-8"><script type="module">
      const m = await import('/assets/installed-sources.js'); m.serve(); window.served = true;</script>`,
    '/app/one.html': '<!doctype html><p>one', '/app/two.html': '<!doctype html><p>two', '/other.html': '<!doctype html><p>another page',
  };
  const asked: { path: string; at: number }[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? '/';
    if (pages[path]) { res.setHeader('content-type', 'text/html'); res.end(pages[path]); return; }
    if (path.startsWith('/assets/') || path.startsWith('/app/js/')) {
      readFile(join(built, normalize(path))).then((body) => { res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream'); res.end(body); },
        () => res.writeHead(404).end());
      return;
    }
    const site = path.replace(/^\/site\//, '');
    asked.push({ path: site, at: Date.now() });
    const item = /^api\.example\.org\/item\/(\w+)$/.exec(site);
    if (item) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ title: `Title of ${item[1]}` })); }
    else if (site === 'img.cdn.example.net/a.png') { res.setHeader('content-type', 'image/png'); res.end(PNG); }
    else res.writeHead(404).end();
  });
  let child: ChildProcess | undefined;
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const packages = join(temp, 'packages'), working = join(temp, 'working');
    writeIndex(packages, [{ manifest: manifest() },
      { manifest: manifest({ id: 'pages', name: 'Pages', pages: [{ name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] }] }) }]);
    writeWorking(working, manifest({ id: 'work', name: 'Working' }));
    const resultPath = join(temp, 'result.json');
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: join(temp, 'profile'), SHIORI_TEST_RESULT: resultPath,
      SHIORI_TEST_PACKAGES: packages, SHIORI_TEST_WORKING: working, SHIORI_TEST_FRAME: join(built, 'source-frame'), SHIORI_TEST_SITE: `http://127.0.0.1:${port}` };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron, [fileURLToPath(new URL('./fixtures/source-installed-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' });
    const deadline = Date.now() + 100_000;
    while (!existsSync(resultPath) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(resultPath), 'the fixture writes its result');
    const r = JSON.parse(await readFile(resultPath, 'utf8'));
    assert.equal(r.error, undefined);

    // The sources as Browse lists them: the one that can't run here isn't there; the working one says it is unreleased.
    assert.equal(r.sources.ok, true);
    assert.deepEqual(r.sources.value.map((s: { id: string; unreleased?: boolean }) => [s.id, !!s.unreleased]), [['example', false], ['work', true]]);

    // Both windows' items, answered in today's shapes.
    const titles = (replies: { ok: boolean; value: { title: string } }[]) => replies.map((x) => x.ok && x.value.title);
    assert.deepEqual([titles(r.one), titles(r.two)], [['Title of a', 'Title of b'], ['Title of c', 'Title of d']]);

    // One pace across both windows: the source's default basis spaces its requests at least a second apart.
    const items = asked.filter((s) => s.path.startsWith('api.example.org/item/'));
    assert.deepEqual(items.map((s) => s.path).sort(), ['a', 'b', 'c', 'd'].map((ref) => `api.example.org/item/${ref}`));
    const gaps = items.slice(1).map((s, i) => s.at - items[i]!.at);
    assert.ok(gaps.every((gap) => gap >= 900), `paced across both windows: ${gaps.join(', ')} ms`);

    // A cover is bytes, whole, as an ArrayBuffer in the window.
    assert.deepEqual(r.cover, { ok: true, type: 'image/png', buffer: true, bytes: [...PNG] });
    assert.equal(r.held, '[object ArrayBuffer]', 'and as the main process hands it to the library\'s connection');
    assert.deepEqual([r.missing.ok, r.missing.code], [false, 'not-found']);
    assert.match(r.other, /^refused: /);

    assert.equal(r.opened, 1, 'one runner page');
    assert.equal(r.windows, 5, 'the runner page, the three pages and one frame\'s window in the wall');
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
