// browse-item.browser.mjs — an item's view in the library's terms, over made-up sources (stand-in-sources.mjs): a single
// work's details drawn as the overview draws a gallery's (its title in Japanese, the details line, the tags as a table
// by kind, no raw "type:name" words, no chip a link), its Source (its page at the source in a new tab, as the
// overview's; none where the source gives no link, a series' too), the same in the gallery Read makes of it; its pages' thumbnails
// (a tile for each page from the first frame, parts asked only as the grid nears the window, a sheet's part cut out of
// it, nothing moving as they come), a tile pressed reading from its page; and a work whose source gives no
// thumbnails, or a series, showing none; a series' details (a built-in one's: its authors and genres) drawn the same,
// over its chapters. And the view as a whole the overview's own: its column, cover, blurred backdrop, title and
// buttons where the overview of the gallery kept from it has them (a desktop's and a phone's widths), its buttons by
// the overview's words, In library the details line's last item; a series read from its first chapter not locked.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const L = { popular: { total: 4, part: 4 } };
const SPEC = { sources: [
  { id: 'alpha', name: 'Alpha', lists: L, details: true, thumbs: { part: 10 }, pages: 60 },
  { id: 'beta', name: 'Beta', lists: L, pages: 8, link: false },
  { id: 'gamma', name: 'Gamma', lists: L, thumbs: { part: 20 }, pages: 300 },
  { id: 'delta', name: 'Delta', lists: L, seriesDetails: true },
  { id: 'epsilon', name: 'Epsilon', lists: L, chapters: 3, locked: [0], pages: 2 },
] };

async function open(t, path, viewport = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const thumbsAsked = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/thumbs/')).map((u) => Number(new URL(u).searchParams.get('part') || 0)));

test('a single work\'s details as the overview draws a gallery\'s, and the same in the gallery Read makes of it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&item=single-one');
  await until(page, () => !!document.querySelector('.browse-info #ovTags') && !!document.querySelector('#browseSource'), null, { what: 'the details and Source' });
  assert.deepEqual(await page.evaluate(() => ({
    title: document.querySelector('.browse-info h1').textContent,
    japanese: document.querySelector('.browse-info .ov-subtitle')?.textContent,
    meta: [...document.querySelectorAll('.browse-info .ov-meta-line')].map((l) => [...l.querySelectorAll('.ov-meta-item')].map((i) => `${i.textContent}${i.querySelector('svg') ? '+' : ''}`)),
    table: [...document.querySelectorAll('.browse-info .ov-tag-row')].map((r) => [r.querySelector('.ov-tag-label').textContent, ...[...r.querySelectorAll('[data-slot="tag"]')].map((c) => c.textContent)]),
    links: [...document.querySelectorAll('.browse-info a')].map((a) => [a.id, a.href, a.target, a.rel, a.dataset.tip, a.textContent]),
    raw: /\w:\w/.test(document.querySelector('.browse-info').textContent.replace(/\d{2}:\d{2}/g, '').replace(/https:\S+/, '')),
  })), {
    title: 'single-one', japanese: 'single-oneの題',
    meta: [['Manga+', '4.5+', '60 pages+'], [`${await page.evaluate(() => { const d = new Date(1700000000000), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; })}+`]],
    table: [['Language', 'japanese'], ['Artist', 'artist 0'], ['Tag', 'glasses ♀', 'action']],
    links: [['browseSource', 'https://example.com/alpha/single-one', '_blank', 'noopener noreferrer', 'Alpha: https://example.com/alpha/single-one', 'Source']], raw: false,
  });
  // Read: the gallery made of it carries the same, in the library's terms.
  await page.click('#browseRead');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  const meta = await page.evaluate(async () => {
    const m = await (await import('/app/js/api.js')).meta.get(new URLSearchParams(location.search).get('g'));
    return { tags: m.tags.map((tg) => `${tg.type}:${tg.name}`), japanese: m.title.japanese, posted: m.uploadDate };
  });
  assert.deepEqual(meta, { tags: ['language:japanese', 'category:Manga', 'artist:artist 0', 'tag:action', 'rating:4.5', 'tag:female:glasses'], japanese: 'single-oneの題', posted: 1700000000 });
});

test('a single work\'s pages as thumbnails: a tile each from the first frame, parts asked as the grid nears the window, a sheet\'s part cut out, nothing moving; a tile reads from its page', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=gamma&item=single-two', { width: 1280, height: 700 });
  await until(page, () => document.querySelectorAll('.browse-thumbs .browse-thumb').length === 300, null, { what: '300 tiles' });
  const boxes = () => page.$$eval('.browse-thumbs .browse-thumb', (ts) => ts.map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height].map((n) => +n.toFixed(2)).join(','); }));
  const first = await boxes();
  assert.equal(await page.$eval('.browse-thumbs', (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length > 3), true, "the overview's grid");
  assert.deepEqual(await page.$eval('.browse-thumb', (b) => { const r = b.getBoundingClientRect(); return [Math.abs(r.height / r.width - Math.SQRT2) < 0.02, b.querySelector('.ov-page-num').textContent]; }), [true, '1']);
  // Parts asked while their tiles are within 800px of the window, and no further; each drawn; a sheet's part the right one.
  const settled = async () => {
    let last = '';
    for (let i = 0; i < 40; i++) {
      const now = JSON.stringify([await thumbsAsked(page), await page.$$eval('.browse-thumbs canvas', (c) => c.length)]);
      if (now === last && JSON.parse(now)[1] === JSON.parse(now)[0].length * 20) return JSON.parse(now)[0];
      last = now; await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`not settled: ${last}`);
  };
  const asked = await settled();
  assert.ok(asked.length >= 1 && asked.length < 15, `some parts, not all: ${asked}`);
  assert.deepEqual(asked, asked.map((_, i) => i), 'in order, none twice');
  assert.ok(await page.$eval(`.browse-thumb[data-page="${asked.length * 20 + 1}"]`, (b) => b.getBoundingClientRect().top > innerHeight + 799), 'the first tile not asked for is more than 800px below the window');
  const colour = (n) => page.$eval(`.browse-thumb[data-page="${n}"] canvas`, (c) => { const d = c.getContext('2d').getImageData(25, 35, 1, 1).data; return [c.width, c.height, `${d[0]},${d[1]},${d[2]}`]; });
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 6].map(colour)), [[50, 71, '170,102,34'], [50, 71, '170,51,102'], [50, 71, '170,102,34'], [50, 71, '170,170,51'], [50, 71, '170,51,102']]);
  // Scrolled to the end: the rest asked part by part, none twice; nothing moved.
  for (let i = 0; i < 60 && (await thumbsAsked(page)).length < 15; i++) { await page.evaluate(() => scrollBy(0, 400)); await new Promise((r) => setTimeout(r, 200)); }
  assert.deepEqual(await settled(), Array.from({ length: 15 }, (_, i) => i));
  assert.deepEqual(await boxes(), first, 'every tile where it was from the first frame');
  // A sheet asked for once for its four pages.
  const sheets = await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/sheet/')));
  assert.equal(sheets.length, new Set(sheets).size, 'each sheet once');
  // A tile pressed: the reader at its page.
  await page.click('.browse-thumb[data-page="7"]');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  assert.equal(new URLSearchParams(await page.evaluate(() => location.search)).get('page'), '7');
});

test('no thumbnails where the source gives none, nor for a series; the series view as it was', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=beta&item=single-three');
  await until(page, () => document.querySelector('.browse-info h1')?.textContent === 'single-three', null, { what: 'the work' });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('#browseSource').length, document.querySelectorAll('.browse-thumbs').length, [...document.querySelectorAll('.browse-info .ov-meta-item')].map((i) => i.textContent),
    [...document.querySelectorAll('.browse-info .ov-tag-row')].map((r) => r.textContent)]), [0, 0, ['8 pages'], ['TagActionDrama']], 'its tags as plain tags');
  await page.goto(`${origin}/browse?source=alpha&item=alpha-popular-0`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-item li').length === 5, null, { what: 'the series' });
  await until(page, () => !!document.querySelector('#browseSource'), null, { what: "the series' Source" });
  assert.deepEqual([await page.$$eval('.browse-thumbs', (g) => g.length), await thumbsAsked(page), await page.$eval('#browseSource', (a) => [a.href, a.target])],
    [0, [], ['https://example.com/alpha/alpha-popular-0', '_blank']]);
});

test('a series\' details as the overview draws a gallery\'s tags, its chapters under them', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=delta&item=delta-popular-0');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 5 && !!document.querySelector('.browse-info #ovTags'), null, { what: 'the series and its details' });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.browse-info .ov-tag-row')].map((r) => [r.querySelector('.ov-tag-label').textContent, ...[...r.querySelectorAll('[data-slot="tag"]')].map((c) => c.textContent)])),
    [['Artist', 'writer one', 'artist two'], ['Tag', 'Drama', 'Healing']]);
});

// What the item's view and the overview both draw, as the window shows it: each part's left, top (in the page) and
// width, the first button, and the backdrop (its box and how it is drawn).
const hero = (page) => page.evaluate(() => {
  const near = (n) => Math.round(n * 10) / 10;
  const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width].map(near); };
  const first = document.querySelector('.series-actions > :is(a, button)'), f = first.getBoundingClientRect();
  const back = document.querySelector('.ov-backdrop'), b = back?.getBoundingClientRect(), drawn = back && getComputedStyle(back);
  return { wrap: box('.ov-wrap'), hero: box('.ov-hero'), cover: box('.series-cover'), info: box('.series-info'), title: box('.series-title-wrap'), subtitle: box('.ov-subtitle'), actions: box('.series-actions'),
    first: [near(f.left), near(f.top + scrollY), near(f.height), first.dataset.variant, first.textContent, getComputedStyle(first).fontSize],
    backdrop: back && [near(b.left), near(b.top + scrollY), near(b.width), near(b.height), drawn.filter, drawn.opacity, drawn.maskImage !== 'none', /^url\(/.test(drawn.backgroundImage), drawn.zIndex],
    meta: box('.ov-meta'), wide: document.documentElement.scrollWidth - innerWidth };
});

test('the item\'s view is the overview\'s: its column, cover, backdrop, title and buttons where the overview of the gallery kept from it has them; the overview\'s words; In library in the details line; a series read from its first open chapter', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844, hasTouch: true, isMobile: true }]) {
    const ctx = await browser.createBrowserContext();
    t.after(() => ctx.close().catch(() => {}));
    const page = await openPage(ctx, origin, { browse: STAND_IN });
    t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
    await standIn(page, SPEC);
    await page.setViewport(viewport);
    await page.goto(`${origin}/browse?source=alpha&item=single-one`, { waitUntil: 'load' });
    await until(page, () => !!document.querySelector('#browseSource') && !!document.querySelector('.series-cover img.ov-thumb') && /^url\(/.test(getComputedStyle(document.querySelector('.ov-backdrop')).backgroundImage), null, { what: 'the item, its cover and backdrop' });
    await page.evaluate(() => document.fonts.ready);
    // Its buttons under its title, by the overview's words; its source named by the header alone.
    assert.deepEqual(await page.$$eval('.series-actions > :is(a, button)', (bs) => bs.map((b) => [b.id, (b.querySelector('.browse-faces > :not([aria-hidden])') ?? b).textContent, b.dataset.variant])),
      [['browseRead', 'Read from start', 'solid'], ['browseDownload', 'Download', 'secondary'], ['browseSource', 'Source', 'secondary']]);
    assert.deepEqual(await page.evaluate(() => [document.querySelector('.series-info').firstElementChild.className, document.querySelector('.series-title-wrap').nextElementSibling.className,
      [...document.querySelectorAll('.browse-item *')].filter((e) => e.children.length === 0 && e.textContent.trim() === 'Alpha').length, document.querySelectorAll('#browseBack').length]),
    ['series-title-wrap', 'ov-subtitle', 0, 0], 'the title first, then its other script, the buttons after; no source line, no back arrow');
    const browse = await hero(page);
    // Kept: In library where the overview says a gallery's states, the last of its details line, in the done colour.
    await page.click('#browseDownload');
    await until(page, () => !!document.querySelector('.ov-meta .browse-held'), null, { what: 'In library', timeout: 30000 });
    assert.deepEqual(await page.evaluate(() => {
      const line = document.querySelector('.ov-meta-line'), last = line.lastElementChild, done = document.createElement('span');
      done.className = 'ov-meta-item done';
      line.append(done);
      const colour = getComputedStyle(done).color;
      done.remove();
      return [last.textContent, last.classList.contains('browse-held'), !!last.querySelector('svg'), getComputedStyle(last).color === colour, document.querySelectorAll('.browse-item .browse-held').length];
    }), ['In library', true, true, true, 1]);
    const gid = await until(page, async () => {
      const api = await import('/app/js/api.js');
      const [found] = await api.galleries.findSource(['single-one'], 'alpha');
      return found && !found.temp && (await api.pages.list(found.gid)).length === 60 && found.gid;
    }, null, { what: 'the gallery whole', timeout: 60000 });
    // The overview of that gallery: every shared part where the item's view had it.
    await page.goto(`${origin}/overview?g=${gid}`, { waitUntil: 'load' });
    await until(page, () => !!document.querySelector('#readStart') && !!document.querySelector('.series-cover img.ov-thumb') && /^url\(/.test(getComputedStyle(document.querySelector('.ov-backdrop')).backgroundImage), null, { what: 'the overview' });
    await page.evaluate(() => document.fonts.ready);
    const overview = await hero(page);
    assert.deepEqual(browse, overview, `${viewport.width}: the item's view against the overview`);
    assert.equal(browse.wide, 0);
  }
  // A series: Read from start reads its first chapter that is not locked.
  const series = await open(t, '/browse?source=epsilon&item=epsilon-popular-0');
  await until(series, () => document.querySelectorAll('.browse-item li').length === 3 && document.querySelector('#browseRead') && !document.querySelector('#browseRead').disabled, null, { what: 'the series' });
  assert.deepEqual(await series.$$eval('.series-actions > :is(a, button)', (bs) => bs.map((b) => [b.id, b.textContent])), [['browseRead', 'Read from start'], ['browseDownload', 'Download'], ['browseSource', 'Source']]);
  await series.click('#browseRead');
  await until(series, () => location.pathname === '/reader', null, { what: 'the reader' });
  assert.equal(await series.evaluate(async () => (await (await import('/app/js/api.js')).meta.get(new URLSearchParams(location.search).get('g'))).sourceId), 'epsilon-popular-0#1');
});
