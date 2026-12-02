// sources.browser.mjs — every built-in source's own cases (app/js/sources/tests/<id>.cases.mjs, found through
// the registry: a source without them fails), each run in Chrome, whose DOMParser the modules parse with,
// through the engine (browse.js) of the built site, over the pages the case names (from the source's
// fixtures, which the built site doesn't carry). Pacing and back-off take no time here; nothing leaves the
// test server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer, chromePath, launch, openPage } from './harness.mjs';
import { SOURCES } from '../../js/sources/registry.js';

const sourcesDir = fileURLToPath(new URL('../../js/sources/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=UTF-8', '.json': 'application/json' };

// What each address a case names answers: { status, headers, body (text) | bytes (numbers) }.
function answersOf(id, answers) {
  return Object.fromEntries(Object.entries(answers).map(([url, a]) => {
    if (typeof a === 'string') {
      const file = join(sourcesDir, 'tests', 'fixtures', id, a);
      return [url, { status: 200, headers: { 'content-type': TYPES[extname(a)] || 'text/plain' }, body: readFileSync(file, 'utf8') }];
    }
    return [url, { status: a.status ?? 200, headers: a.headers || {}, ...(a.bytes ? { bytes: a.bytes } : { body: '' }) }];
  }));
}

let server, origin, browser, page;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  page = await openPage(browser, origin);
  // A page of the built site's origin with no policy of its own, for the engine's modules to load into (its
  // missing icon is no problem of the app's).
  await page.goto(`${origin}/app/js/sources/registry.js`, { waitUntil: 'networkidle0' });
  page.problems.length = 0;
});
after(async () => { await browser?.close(); server?.close(); });

for (const { id } of SOURCES) {
  const casesFile = join(sourcesDir, 'tests', `${id}.cases.mjs`);
  test(`${id}: has cases`, () => assert.ok(existsSync(casesFile), `every built-in source has ${id}.cases.mjs`));
  if (!existsSync(casesFile)) continue;
  const { default: cases } = await import(pathToFileURL(casesFile).href);
  for (const c of cases) {
    test(`${id}: ${c.name}`, async (t) => {
      if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
      const ran = await page.evaluate(async (id, call, args, answers) => {
        const { createBrowse } = await import('/app/js/browse.js');
        const { SOURCES } = await import('/app/js/sources/registry.js');
        const requests = [], unanswered = [];
        let time = 0;
        const browse = createBrowse({
          registry: SOURCES,
          // A pause for pace or back-off passes at once; a deadline never comes.
          now: () => time,
          wait: (ms) => (ms >= 20_000 ? new Promise(() => {}) : ((time += ms), Promise.resolve())),
          transport: async (sourceId, { url, headers }) => {
            if (sourceId !== id) throw new Error(`asked for ${sourceId}`);
            requests.push({ url, headers });
            const a = answers[url];
            if (!a) { unanswered.push(url); throw new TypeError(`nothing answers ${url}`); }
            const body = a.bytes ? new Uint8Array(a.bytes).buffer : new TextEncoder().encode(a.body).buffer;
            return { status: a.status, url, headers: a.headers, body };
          },
        });
        const plain = (v) => JSON.parse(JSON.stringify(v, (_, x) => (x instanceof ArrayBuffer ? [...new Uint8Array(x)] : x)));
        try {
          return { result: plain(await browse[call](id, ...args)), requests, unanswered };
        } catch (e) {
          return { result: { error: e.code || String(e) }, message: e.message, requests, unanswered };
        }
      }, id, c.call, c.args, answersOf(id, c.answers));
      assert.deepEqual(ran.unanswered, [], 'every address asked for is one the case answers');
      assert.deepEqual(ran.result, c.expect, ran.message);
      if (c.requests) assert.deepEqual(ran.requests, c.requests);
      assert.deepEqual(page.problems, []);
    });
  }
}
