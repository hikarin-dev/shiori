// translate-usage.browser.mjs — an account whose plan limits its pages and sets its models, in the app:
// Settings → Translation without the pipeline and with what is left; the line under a page while a
// translation runs; and a gallery with more pages than are left, translated in part when agreed to.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { startTranslator, CAPS } from './stand-in-translator.mjs';

let server, origin, browser, tr;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); await tr?.close(); });

// A plan that sets the models: one a stage, the target language the only option.
const FIXED = { ...structuredClone(CAPS), pipeline: 'fixed', presets: [], etag: 'fixed', stages: CAPS.stages.map((stage) => ({ ...stage,
  implementations: [{ ...(stage.implementations.find((i) => i.default && i.available !== false) ?? stage.implementations.find((i) => i.available !== false)), default: true }],
  params: stage.params.filter((p) => p.key === 'translator.target_lang') })) };
const USAGE = { plan: 'Basic', live: true, left: 3, extra: 2, held: 0, pagesPerJob: 200, jobsAtOnce: 2, megapixelsPerPage: null,
  windows: [{ window: 'hour', limit: 40, used: 37, left: 3, resets_in: 1390 }, { window: 'day', limit: 100, used: 37, left: 63, resets_in: null }] };

async function open(t, { caps = FIXED, usage = USAGE, path = '/settings', viewport } = {}) {
  await tr?.close();
  tr = await startTranslator({ caps });
  tr.state.usage = usage;
  const page = await openPage(browser, origin, { allow: [tr.origin] });
  t.after(() => page.close().catch(() => {}));
  if (viewport) await page.setViewport(viewport);
  await page.goto(`${origin}/CHANGELOG.md`, { waitUntil: 'load' });
  await page.evaluate(async (url) => {
    const api = await import('/app/js/api.js');
    for (const key of Object.keys(localStorage)) if (key.startsWith('shiori')) localStorage.removeItem(key);
    localStorage.setItem('shiori:translateSettings', JSON.stringify({ serverUrl: url, serverToken: 'shiori_key' }));
    const c = new OffscreenCanvas(60, 90); c.getContext('2d').fillRect(0, 0, 60, 90);
    const png = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: '77', title: { english: 'Five pages', japanese: '', pretty: '' }, tags: [], numPages: 5, translated: false });
    for (let n = 1; n <= 5; n++) await api.pages.put('77', n, png);
  }, tr.origin);
  page.problems.length = 0;
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const skip = (t) => { if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return true; } return false; };
const panel = async (page) => {
  await until(page, () => !!document.getElementById('navTranslation'), null, { what: 'Settings' });
  await page.click('#navTranslation');
  await until(page, () => !!document.getElementById('translateUsage') && !!document.getElementById('translateLanguageField'), null, { what: 'the panel' });
};
// A job of this gallery told on the jobs channel, as its runner tells it.
const news = (page, job) => page.evaluate((job) => { const c = new BroadcastChannel('shiori-jobs'); c.postMessage({ gid: '77', kind: 'translate', ...job }); setTimeout(() => c.close(), 50); }, job);

for (const [name, viewport] of [['a desktop', { width: 1280, height: 900 }], ['a phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
  test(`Settings on ${name}: no pipeline to choose, and what is left of each limit`, async (t) => {
    if (skip(t)) return;
    const page = await open(t, { viewport });
    await panel(page);
    const said = await page.evaluate(() => ({
      pipeline: !!document.getElementById('translateSummary'), advanced: !!document.getElementById('openTranslateModalBtn'),
      plan: document.getElementById('usagePlan').textContent,
      rows: [...document.querySelectorAll('#translateUsage [data-slot=setting-row]')].map((r) => r.innerText.split('\n').filter((l) => l !== 'x').join(' | ').replace(/\d+:\d\d/, 'm:ss')),
      over: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.deepEqual(said, { pipeline: false, advanced: false, plan: 'Basic', over: 0, rows: [
      'This hour | Resets in m:ss | 3 of 40 left', 'Today | Not used yet | 63 of 100 left', 'Extra pages | 2', 'Pages per translation | 200', 'Translations at the same time | 2'] });
    const words = () => page.evaluate(() => document.querySelector('#translateUsage [data-window=hour]').innerText);
    const first = await words();
    await until(page, (was) => document.querySelector('#translateUsage [data-window=hour]').innerText !== was, first, { timeout: 3000, what: 'the countdown' });
    assert.deepEqual(page.problems, []);
  });

  test(`the line on ${name}: while a translation runs, over nothing and in nobody's way`, async (t) => {
    if (skip(t)) return;
    const page = await open(t, { path: '/library', viewport });
    await until(page, () => !!document.querySelector('.card-btn-translate'), null, { what: 'the card' });
    assert.equal(await page.evaluate(() => !!document.querySelector('#usageLine')), false, 'nothing at rest');
    await news(page, { status: 'progress', done: 1, total: 5 });
    await until(page, () => !!document.querySelector('#usageLine [data-shown]'), null, { what: 'the line' });
    const at = () => page.evaluate(() => {
      const r = document.querySelector('#usageLine [data-slot=status-pill]').getBoundingClientRect(), bar = document.querySelector('.phone-bar')?.getBoundingClientRect();
      return { text: document.querySelector('#usageLine').textContent, middle: (r.left + r.right) / 2, left: r.left, right: r.right, bottom: r.bottom, lines: Math.round(r.height),
        over: bar ? bar.top - r.bottom : innerHeight - r.bottom, hit: document.querySelector('#usageLine').contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)), width: document.documentElement.clientWidth };
    });
    const a = await at();
    assert.match(a.text, /^3 pages left this hour · resets in 23:\d\d$/);
    assert.ok(Math.abs(a.middle - a.width / 2) < 1 && a.left >= 16 && a.right <= a.width - 16, JSON.stringify(a));
    assert.ok(a.over > 0, `clear of the window's foot and of a phone's bar: ${a.over}`);
    assert.ok(a.lines < 45, 'one line');
    assert.equal(a.hit, false, 'a press goes through it');
    await until(page, (was) => document.querySelector('#usageLine').textContent !== was, a.text, { timeout: 3000, what: 'the countdown' });
    assert.ok(Math.abs((await at()).bottom - a.bottom) < 0.5);
    await news(page, { status: 'done', done: 5, total: 5 });
    await until(page, () => !document.querySelector('#usageLine [data-shown]'), null, { timeout: 9000, what: 'the line gone' });
  });
}

test('more pages than are left: the first are offered; none left is told; a plan with no limits asks as ever', async (t) => {
  if (skip(t)) return;
  const page = await open(t, { path: '/library' });
  const press = async () => {
    await until(page, () => !!document.querySelector('.card-btn-translate:not([disabled])'), null, { what: 'the translate button' });
    await page.evaluate(() => document.querySelector('.card-btn-translate').click());
    await until(page, () => !!document.querySelector('[role=dialog] h2, [role=alertdialog] h2'), null, { what: 'the question' });
    const said = await page.evaluate(() => document.querySelector('[role=dialog], [role=alertdialog]').innerText.replace(/\d+:\d\d/, 'm:ss'));
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('[role=dialog], [role=alertdialog]'), null, { what: 'closed' });
    return said;
  };
  const offer = await press();
  assert.match(offer, /^Translate the first 3 pages\?/);
  assert.match(offer, /3 pages left this hour · resets in m:ss/);
  assert.match(offer, /The other 2 pages/);
  tr.state.usage = { ...USAGE, left: 0, windows: [{ ...USAGE.windows[0], left: 0, used: 40 }] };
  assert.match(await press(), /^Page limit reached\s+0 pages left this hour · resets in m:ss/);
  tr.state.usage = { ...USAGE, left: 50, pagesPerJob: 2 };
  assert.match(await press(), /^Translate the first 2 pages\?\s+Up to 2 pages per translation/);
  tr.state.usage = { ...USAGE, left: null, windows: [], pagesPerJob: null };
  assert.match(await press(), /^Translate this gallery\?/);
  assert.equal(tr.state.requests.filter((r) => /gallery/.test(r.path)).length, 0, 'nothing was sent');
  assert.ok(tr.state.requests.filter((r) => r.path === '/usage').every((r) => r.token === 'shiori_key'));
  assert.deepEqual(page.problems, []);
});

test('an account with no limits: its plan and no limit in Settings, no line while it translates, its pipeline to choose', async (t) => {
  if (skip(t)) return;
  const page = await open(t, { caps: CAPS, usage: { ...USAGE, plan: 'Tier 1', left: null, extra: 0, windows: [], pagesPerJob: null, jobsAtOnce: null } });
  await panel(page);
  assert.deepEqual(await page.evaluate(() => [document.getElementById('usagePlan').textContent, document.querySelector('#translateUsage [data-slot=setting-row]').innerText.replace(/\n+/g, ' | '),
    !!document.getElementById('translateSummary'), !!document.getElementById('openTranslateModalBtn')]), ['Tier 1', 'Pages | No limit', true, true]);
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('.card-btn-translate'), null, { what: 'the card' });
  await news(page, { status: 'progress', done: 1, total: 5 });
  await until(page, () => /1 \/ 5/.test(document.querySelector('.card-prog-label')?.textContent ?? ''), null, { what: 'the job on its card' });
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(await page.evaluate(() => !!document.querySelector('#usageLine')), false);
});
