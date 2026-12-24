// look-rules.browser.mjs — rules of the app's looks that hold whatever the look, the zoom or the kind
// of scrollbar, each of which was once a figure written for one case and wrong in another (the owner's
// list of 2026-12-05). Each is stated as the relation that has to hold, not as that case's numbers:
//
//   - A list opened from the header is drawn where layout puts it, also right after the look changed
//     with the page open (the header's place changed with no scroll: a list laid out against the stuck
//     header from outside it was drawn 16px off, which only the picture's pixels show).
//   - The search box's placeholder starts where typed words start, in every look.
//   - What is drawn over a card's cover (the favourite, the badge) is as far in from the cover's edges
//     on both sides, in every look; the cover's corners are the card's less its inset; a cover with no
//     card round it (Browse's) is not set in, and its title starts under its left edge.
//   - A card's tag is as high as the row that shows one row of tags, at every zoom (zoomed out, a tag's
//     1px frame is a whole device pixel: a tag taller than its row had its bottom cut off).
//   - Hovering a card styles that card again and no other, however many cards come before it; going
//     from card to card lifts nothing onto a layer (its text would lose its smoothing).
//   - What stands in a card's corner keeps the corner's curve (the first tag always; the badge and the
//     heart on a cover to the card's edges). The card's whole layout contract: plans/gallery-card-spec.md.
//   - A switch's knob when on and a slider's thumb are white in every look and mode.
//   - A suggestion list scrolled to its end leaves its last row as far from its end as its first is
//     from its start, and the drawn scrollbar's track ends clear of the frame's corner.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { layerWatch } from './layers.mjs';

const LOOKS = [['classic', 'dark'], ['marshmallow', 'dark'], ['marshmallow', 'light'], ['mochi', 'dark'], ['mochi', 'light']];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
const scaled = {};
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  for (const scale of [0.8, 0.9, 1, 1.25]) {
    scaled[scale] = await puppeteer.launch({ executablePath: chromePath(), headless: true, ignoreDefaultArgs: ['--hide-scrollbars'],
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', `--force-device-scale-factor=${scale}`] });
  }
});
after(async () => { await browser?.close(); for (const b of Object.values(scaled)) await b.close(); server?.close(); });

// A page of `browserOf` on `path`, with `stored` in its localStorage before it starts.
async function open(browserOf, path, stored = {}, size = { width: 1280, height: 900 }) {
  const page = await openPage(browserOf, origin);
  if (size) await page.setViewport(size);
  await page.evaluateOnNewDocument((stored) => { if (sessionStorage.getItem('stored-set')) return; sessionStorage.setItem('stored-set', '1'); for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value); }, stored);
  await page.goto(origin + path, { waitUntil: 'load' });
  return page;
}
const look = (theme, mode, more = {}) => ({ 'shiori-theme': theme, 'shiori-mode': mode, ...more });
const DRAWN = { 'shiori:customScrollbar': 'true' };
// How many of two pictures' pixels differ (by more than a rounding of colour).
const differing = (page, a, b) => page.evaluate(async (a, b) => {
  const read = async (png) => { const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()); const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0); return ctx.getImageData(0, 0, bmp.width, bmp.height); };
  const [x, y] = [await read(a), await read(b)];
  if (x.width !== y.width || x.height !== y.height) return -1;
  let n = 0;
  for (let i = 0; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 24) n++;
  return n;
}, a, b);

test('a list opened from the header is drawn where layout puts it, right after the look changed with the page open', { skip: !chromePath() }, async () => {
  const page = await open(browser, '/settings');
  const ready = () => until(page, () => !!document.getElementById('navAppearance') && !!document.querySelector('.app-header .page-nav'), null, { what: 'Settings' });
  await ready();
  const tab = async (i) => { await (await page.$$('#settingsNav [role="tab"]'))[i].click(); await sleep(400); };
  // The header's menu opened; the picture of where its list begins, and where layout says it is.
  const menu = async () => {
    await page.click('.app-header .page-nav [data-slot="select-trigger"]');
    await until(page, () => !!document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the header\'s list' });
    await sleep(600);
    const at = await page.evaluate(() => {
      const t = document.querySelector('.app-header .page-nav').getBoundingClientRect(), list = document.querySelector('[data-slot="select-list"][data-open]'), l = list.getBoundingClientRect();
      const placed = list.closest('[data-slot="select-positioner"]');
      let holder = placed.parentElement; while (holder && getComputedStyle(holder).position !== 'sticky') holder = holder.parentElement;
      return { top: l.top, gap: l.top - t.bottom, inStuck: !!holder, position: getComputedStyle(placed).position, clip: { x: Math.floor(l.left) - 2, y: Math.floor(t.bottom) - 4, width: Math.ceil(l.width) + 4, height: 64 } };
    });
    const png = await page.screenshot({ clip: at.clip, encoding: 'base64', captureBeyondViewport: false });
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the list closed' });
    await sleep(300);
    return { ...at, png };
  };
  // Classic, then Marshmallow chosen in Settings (its header moves 16px down with no scroll), then another tab.
  await tab(1);
  await page.click('#themeSelect');
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(300);
  await (await page.evaluateHandle(() => [...document.querySelectorAll('[data-slot="select-list"][data-open] [data-slot="select-option"]')].find((o) => o.textContent.trim() === 'Marshmallow'))).click();
  await until(page, () => document.documentElement.dataset.theme === 'marshmallow', null, { what: 'Marshmallow shown' });
  await sleep(500);
  await tab(0);
  const changed = await menu();
  // The same page loaded in that look: nothing changed under it.
  await page.reload({ waitUntil: 'load' });
  await ready();
  await sleep(600);
  await tab(0);
  const loaded = await menu();
  assert.deepEqual([changed.inStuck, changed.position], [true, 'absolute'], 'a list opened from inside a stuck box is placed inside that box, so it moves with it');
  assert.equal(changed.top, loaded.top, 'layout puts the list at one place either way');
  assert.equal(await differing(page, changed.png, loaded.png), 0, 'and it is drawn at that place: the picture after the change is the picture after a load');
  // Placed in the header, it is still a list to choose from: a page chosen is gone to.
  await page.click('.app-header .page-nav [data-slot="select-trigger"]');
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(300);
  await (await page.evaluateHandle(() => [...document.querySelectorAll('[data-slot="select-list"][data-open] [data-slot="select-option"]')].find((o) => o.textContent.trim() === 'Tasks'))).click();
  await until(page, () => location.pathname === '/tasks', null, { what: 'the Tasks page' });
  await page.close();
});

test('the search box\'s placeholder starts where typed words start, in every look', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of LOOKS) {
    const page = await open(browser, '/library', look(theme, mode));
    await until(page, () => !!document.querySelector('#searchBox'), null, { what: 'the search box' });
    const placeholder = await page.evaluate(() => { const box = document.querySelector('#searchBox'), s = getComputedStyle(box), p = getComputedStyle(box, '::before'); return { content: p.content, left: parseFloat(p.left) + parseFloat(s.borderLeftWidth) }; });
    assert.ok(placeholder.content && placeholder.content !== 'none', `${theme} ${mode}: the empty box shows its placeholder`);
    await page.click('#searchBox');
    await page.keyboard.type('a');
    await sleep(300);
    const typed = await page.evaluate(() => { const box = document.querySelector('#searchBox'), r = document.createRange(); r.selectNodeContents(box); return r.getBoundingClientRect().left - box.getBoundingClientRect().left; });
    assert.ok(Math.abs(typed - placeholder.left) <= 0.5, `${theme} ${mode}: the placeholder starts ${placeholder.left}px in, typed words ${typed}px in`);
    await page.close();
  }
});

test('what is drawn over a card\'s cover is as far in on both sides, the cover\'s corners follow the card\'s, and a cover with no card round it is not set in', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of LOOKS) {
    const page = await open(browser, '/components', look(theme, mode));
    await until(page, () => !!document.querySelector('.card .card-fav') && !!document.querySelector('.card .card-series-badge'), null, { what: 'the cards' });
    await sleep(500);
    const seen = await page.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.card-fav') && c.querySelector('.card-series-badge'));
      const cover = card.querySelector('.card-thumb-wrap'), c = cover.getBoundingClientRect(), k = card.getBoundingClientRect(), f = card.querySelector('.card-fav').getBoundingClientRect(), b = card.querySelector('.card-series-badge').getBoundingClientRect();
      // The frame is the card's ring (its ::after), the cover's room its own transparent border, its
      // picture clipped to the box inside that border (gallery-card-spec.md rules 1, 2).
      const cs = getComputedStyle(card), ring = parseFloat(getComputedStyle(card, '::after').borderLeftWidth), ws = getComputedStyle(cover), room = parseFloat(ws.borderLeftWidth);
      const inset = c.left + room - k.left - ring;
      // A cover and a title as Browse draws them: in a tile that is no card.
      const tile = document.createElement('div'); tile.className = 'browse-tile'; tile.style.width = '200px';
      tile.innerHTML = '<a class="card-thumb-wrap" style="height: 120px"></a><div class="card-title">A title</div>'; document.body.append(tile);
      const ts = getComputedStyle(tile.querySelector('.card-thumb-wrap')), margins = [ts.marginTop, ts.marginRight, ts.marginBottom, ts.marginLeft];
      tile.hidden = true;
      return { fav: [f.top - c.top, c.right - f.right], badge: [b.top - c.top, b.left - c.left], inset, radius: [parseFloat(cs.borderTopLeftRadius) - ring, parseFloat(ws.borderTopLeftRadius) - room], room,
        tile: margins };
    });
    const what = `${theme} ${mode}`;
    // (Each as far in on both sides. Not as far in as each other: since v1.4.2, e5ea7ec, each round end is
    // centred on the card's corner's centre, the heart's 13px and the badge's 12px, so the heart is a pixel
    // nearer the edges; the next test holds that, gallery-card-spec.md rule 5.)
    assert.equal(seen.fav[0], seen.fav[1], `${what}: the favourite as far from the cover's top as from its side (${seen.fav})`);
    assert.equal(seen.badge[0], seen.badge[1], `${what}: the badge as far from the cover's top as from its side (${seen.badge})`);
    // Set in, the cover's curve is the frame's inner one less the inset (concentric); against the frame
    // (since v1.4.2, e5ea7ec) it is three quarters of the frame's width tighter, so the picture's smoothed
    // corner lies under the frame (rule 4): the one figure, its room being the frame's width there, 0 set in.
    assert.ok(Math.abs(seen.radius[1] - Math.max(0, seen.radius[0] - seen.inset - 0.75 * seen.room)) <= 0.01, `${what}: a cover set in ${seen.inset}px (its room ${seen.room}px) is rounded ${seen.radius[1]}px inside a frame rounded ${seen.radius[0]}px`);
    assert.deepEqual(seen.tile, ['0px', '0px', '0px', '0px'], `${what}: a cover with no card round it has no margin, so what is under it starts at its edge`);
    await page.close();
  }
});

// What stands in a rounded corner keeps the corner's curve (concentric): its round end's centre on the
// corner's own. The first tag on the card's bottom corner in every cover and border style; the series
// badge and the heart on the cover's top corners where the cover reaches the card's edges. A cover set in
// has corners too tight for them (the owner kept it so, 2026-12-06): there they keep 8px from its edges.
test('what stands in a card\'s corner keeps the corner\'s curve: the first tag always, the badge and the heart on a cover to the card\'s edges', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of [['classic', 'dark'], ['marshmallow', 'light']]) for (const cover of ['full', 'inset']) for (const border of ['solid', 'shadow']) {
    const page = await open(browser, '/components', look(theme, mode, { 'shiori-cover': cover, 'shiori-border': border }));
    await until(page, () => [...document.querySelectorAll('.card')].some((c) => c.querySelector('.card-fav') && c.querySelector('.card-series-badge') && c.querySelector('.card-tags > *')), null, { what: 'the cards' });
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.card-fav') && c.querySelector('.card-series-badge') && c.querySelector('.card-tags > *'));
      const k = card.getBoundingClientRect(), R = parseFloat(getComputedStyle(card).borderBottomLeftRadius);
      // The cover's corner as drawn: its clip's curve on the box inside its transparent border.
      const wrap = card.querySelector('.card-thumb-wrap'), ws = getComputedStyle(wrap), w = wrap.getBoundingClientRect();
      const room = parseFloat(ws.borderLeftWidth), r = parseFloat(ws.borderTopLeftRadius) - room;
      const inner = { left: w.left + room, right: w.right - room, top: w.top + parseFloat(ws.borderTopWidth) };
      const b = card.querySelector('.card-series-badge').getBoundingClientRect(), f = card.querySelector('.card-fav').getBoundingClientRect(), t = card.querySelector('.card-tags > *').getBoundingClientRect();
      const off = (a, c) => Math.round(Math.hypot(a[0] - c[0], a[1] - c[1]) * 100) / 100;
      return {
        // (The card's corner, its centre in from its outer edge by its radius. A cover to the card's edges
        // shows the card's corner, the frame drawn over the cover's own clip, which is a little tighter
        // to lie under it: gallery-card.css.)
        tag: off([t.left + t.height / 2, t.bottom - t.height / 2], [k.left + R, k.bottom - R]),
        badge: off([b.left + b.height / 2, b.top + b.height / 2], [k.left + R, k.top + R]),
        heart: off([f.right - f.height / 2, f.top + f.height / 2], [k.right - R, k.top + R]),
        gaps: [b.left - inner.left, b.top - inner.top, inner.right - f.right, f.top - inner.top].map((n) => Math.round(n * 100) / 100),
        coverRadius: r,
      };
    });
    const what = `${theme} ${mode}, ${cover} cover, ${border}`;
    assert.ok(seen.tag <= 0.01, `${what}: the first tag's end is ${seen.tag}px off the card's corner's centre`);
    if (cover === 'full') {
      for (const piece of ['badge', 'heart']) assert.ok(seen[piece] <= 0.01, `${what}: the ${piece}'s end is ${seen[piece]}px off the card's corner's centre`);
    } else {
      assert.deepEqual(seen.gaps, [8, 8, 8, 8], `${what}: the badge and the heart keep 8px from the cover's top and sides (its corner ${seen.coverRadius}px)`);
    }
    await page.close();
  }
});

test('a card\'s tag, and a language\'s flag among them (in its own shape), is as high as the row that shows one row of tags, at every zoom', { skip: !chromePath() }, async () => {
  for (const scale of Object.keys(scaled)) {
    for (const theme of ['classic', 'marshmallow']) {
      const page = await open(scaled[scale], '/components', look(theme, 'dark'), null);
      await until(page, () => !!document.querySelector('.card .card-tags .card-tag'), null, { what: 'the cards' });
      await sleep(500);
      const seen = await page.evaluate(async () => {
        // (The flags' pictures come as they near the window: asked for now, and waited for.)
        await Promise.all([...document.querySelectorAll('.card-tag-flag .flag-img')].map((img) => { img.loading = 'eager'; return img.decode().catch(() => {}); }));
        let n = 0, over = 0, flags = 0, flagOver = 0, shape = 0; const corners = new Set();
        for (const row of document.querySelectorAll('.card:not([data-force]) .card-tags')) { const r = row.getBoundingClientRect(); if (!r.height) continue;
          for (const tag of row.querySelectorAll('.card-tag')) { const t = tag.getBoundingClientRect(); if (t.top > r.top + 1) continue; n++; over = Math.max(over, Math.abs(t.bottom - r.bottom), Math.abs(t.top - r.top)); }
          for (const flag of row.querySelectorAll('.card-tag-flag .flag-img')) { const f = flag.getBoundingClientRect(); if (f.top > r.top + 1 || !flag.naturalHeight) continue; flags++;
            const tag = row.querySelector('.card-tag'); if (tag) corners.add(`${getComputedStyle(flag).borderTopLeftRadius} beside ${getComputedStyle(tag).borderTopLeftRadius}`);
            flagOver = Math.max(flagOver, Math.abs(f.bottom - r.bottom), Math.abs(f.top - r.top));
            // (The picture inside its frame, against the file's own shape.)
            const frame = parseFloat(getComputedStyle(flag).borderTopWidth) * 2;
            shape = Math.max(shape, Math.abs((f.width - frame) / (f.height - frame) / (flag.naturalWidth / flag.naturalHeight) - 1)); } }
        return { n, over, flags, flagOver, shape, corners: [...corners], dpr: devicePixelRatio };
      });
      assert.ok(seen.n > 20, `the specimens' tags are measured (${seen.n})`);
      assert.ok(seen.over < 0.01, `${theme} at ${seen.dpr} device pixels a pixel: a first-row tag's edges are ${seen.over}px off its row's`);
      assert.ok(seen.flags > 0, `the specimens' flags are measured (${seen.flags})`);
      assert.ok(seen.flagOver < 0.01, `${theme} at ${seen.dpr}: a flag's edges are ${seen.flagOver}px off its row's`);
      assert.ok(seen.shape < 0.02, `${theme} at ${seen.dpr}: a flag keeps its picture's shape (off by ${(seen.shape * 100).toFixed(1)}%)`);
      assert.ok(seen.corners.length > 0 && seen.corners.every((pair) => pair.split(' beside ')[0] === pair.split(' beside ')[1]), `${theme}: a flag's corners are its row's tags': ${seen.corners.join(', ')}`);
      await page.close();
    }
  }
});

test('hovering a card styles that card again and no other, however many come before it', { skip: !chromePath() }, async () => {
  const page = await open(browser, '/tasks', look('marshmallow', 'dark', { 'shiori:libPerPage': JSON.stringify('100') }), { width: 1280, height: 900 });
  await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(60, 84); c.getContext('2d').fillRect(0, 0, 60, 84);
    const blob = await c.convertToBlob({ type: 'image/png' });
    await Promise.all(Array.from({ length: 60 }, async (_, i) => {
      const gid = String(1790000009001 + i);
      await api.meta.put({ galleryId: gid, title: { english: `Gallery ${i} with a title long enough to grow when hovered over, over two lines and more`, japanese: '', pretty: '' }, tags: Array.from({ length: 12 }, (_, k) => ({ type: 'tag', name: `tag ${k}`, url: '' })), numPages: 1 });
      await api.pages.put(gid, 1, blob);
    }));
  });
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('#grid > .card .card-thumb[src]').length === 60, null, { what: 'the library' });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(1500);
  const counts = await page.evaluate(() => { const cards = [...document.querySelectorAll('#grid > .card')]; return { cards: cards.length, inOne: cards.at(-1).querySelectorAll('*').length + 1 }; });
  const last = await page.evaluate(() => { const r = [...document.querySelectorAll('#grid > .card')].at(-1).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.4 }; });
  // The browser's own account of each style pass while the pointer comes onto the last card and leaves it.
  const cdp = await page.createCDPSession();
  const styled = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (e.name === 'UpdateLayoutTree' && e.args?.elementCount != null) styled.push(e.args.elementCount); });
  await page.mouse.move(5, 5);
  await sleep(600);
  await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
  await page.mouse.move(last.x, last.y, { steps: 3 });
  await sleep(500);
  await page.mouse.move(5, 5, { steps: 3 });
  await sleep(700);
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  assert.ok(styled.length > 0, 'the style passes were counted');
  const most = Math.max(...styled);
  assert.ok(most <= counts.inOne * 3, `the largest style pass took ${most} elements: one card is ${counts.inOne}, the ${counts.cards} cards ${counts.cards * counts.inOne}`);
  // And the order kept: a card left for the one under it stays over that one while it shrinks back.
  const order = await page.evaluate(() => { const cards = [...document.querySelectorAll('#grid > .card')]; const cols = cards.findIndex((c) => c.getBoundingClientRect().top > cards[0].getBoundingClientRect().top + 5); return { cols, isolated: getComputedStyle(document.querySelector('#grid')).isolation }; });
  assert.equal(order.isolated, 'isolate', 'the cards\' places are the grid\'s own: none is drawn over the header');
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(400);
  const pts = await page.evaluate((cols) => { const cards = [...document.querySelectorAll('#grid > .card')], a = cards[0].getBoundingClientRect(), b = cards[cols].getBoundingClientRect(); return { a: { x: a.left + a.width / 2, y: a.top + a.height / 2 }, b: { x: b.left + b.width / 2, y: Math.min(b.bottom - 30, innerHeight - 12) }, cols }; }, order.cols);
  const places = () => page.evaluate((cols) => { const cards = [...document.querySelectorAll('#grid > .card')]; return [cards[0], cards[cols], cards[1]].map((c) => Number(getComputedStyle(c).zIndex)); }, order.cols);
  await page.mouse.move(pts.a.x, pts.a.y);
  await sleep(600);
  await page.mouse.move(pts.b.x, pts.b.y, { steps: 4 });
  await sleep(60);
  const [left, hovered, resting] = await places();
  assert.ok(left > hovered && hovered > resting, `just left for the card under it: the one left ${left}, the hovered ${hovered}, one at rest ${resting}`);
  await sleep(600);
  assert.equal((await places())[0], resting, 'shrunk back, it is with the resting cards again');
  await page.mouse.move(pts.a.x, pts.a.y, { steps: 4 });
  await sleep(60);
  const [above, under] = await places();
  assert.ok(above > under && under > resting, `a card left for the one above it goes under that one at once: ${above} over ${under}`);
  await page.close();
});

// What holds cards is a layer over what follows it in the page: a card grown under the pointer covers the
// page buttons under the grid, in every look (they are positioned, and were drawn over the card).
// The pointer going from one card to the next lifts nothing onto a layer of its own (rule 29): a card's
// quick actions and heart fade by their colours and slide by `top`, never by opacity or a transform,
// whose animation is the compositor's and lifts whatever is drawn over it (the card's frame, then the
// card's number and title) onto a layer, where its text loses its smoothing for the animation's time.
test('the pointer going from card to card lifts nothing onto a layer, framed or on a shadow', { skip: !chromePath() }, async () => {
  for (const border of ['solid', 'shadow']) {
    const page = await open(browser, '/tasks', look('classic', 'dark', { 'shiori-border': border }), { width: 1280, height: 900 });
    await page.evaluate(async () => {
      const api = await import('/app/js/api.js');
      const tags = Array.from({ length: 30 }, (_, i) => ({ type: 'tag', name: `tag number ${i}`, url: '' }));
      for (let i = 0; i < 6; i++) {
        const gid = String(1790000009501 + i);
        const c = new OffscreenCanvas(300, 450); const x = c.getContext('2d'); x.fillStyle = `hsl(${i * 40} 60% 50%)`; x.fillRect(0, 0, 300, 450);
        await api.meta.put({ galleryId: gid, title: { english: `Card ${i} with a long title that runs over several lines`, japanese: '', pretty: '' }, tags, numPages: 1 });
        await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
      }
    });
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await until(page, () => document.querySelectorAll('#grid > .card .card-thumb[src]').length >= 2, null, { what: 'the cards' });
    const at = await page.evaluate(() => [...document.querySelectorAll('#grid > .card')].slice(0, 2).map((c) => { const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; }));
    await page.mouse.move(...at[0]); await sleep(800);
    const watch = await layerWatch(page);
    const seen = await watch.during(() => page.mouse.move(...at[1]));
    await watch.close();
    assert.deepEqual({ animated: seen.animated, gained: seen.gained }, { animated: [], gained: [] }, `${border}: from card to card (running: ${seen.running.join(', ')})`);
    await page.close();
  }
});

test('a card grown under the pointer is drawn over the page buttons under the grid', { skip: !chromePath() }, async () => {
  const context = await browser.createBrowserContext();
  const page = await open(context, '/tasks', look('classic', 'dark', { 'shiori:libPerPage': JSON.stringify('25') }), { width: 1400, height: 900 });
  await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(60, 84); c.getContext('2d').fillRect(0, 0, 60, 84);
    const blob = await c.convertToBlob({ type: 'image/png' });
    await Promise.all(Array.from({ length: 30 }, async (_, i) => {
      const gid = String(1790000019001 + i);
      await api.meta.put({ galleryId: gid, title: { english: `Gallery ${i} with a title long enough to grow when hovered over, over two lines and more`, japanese: '', pretty: '' }, tags: Array.from({ length: 30 }, (_, k) => ({ type: 'tag', name: `tag ${k}`, url: '' })), numPages: 1 });
      await api.pages.put(gid, 1, blob);
    }));
  });
  for (const [theme, mode] of LOOKS) {
    await page.evaluate(([theme, mode]) => { localStorage.setItem('shiori-theme', theme); localStorage.setItem('shiori-mode', mode); }, [theme, mode]);
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await until(page, () => document.querySelectorAll('#grid > .card .card-thumb[src]').length === 25 && !!document.querySelector('#pagination [aria-current="page"]'), null, { what: 'a page of the library' });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(500);
    // The last card that stands over the shown page's button.
    const at = await page.evaluate(() => {
      const button = document.querySelector('#pagination [aria-current="page"]').getBoundingClientRect(), x = button.left + button.width / 2;
      const card = [...document.querySelectorAll('#grid > .card')].reverse().find((c) => { const r = c.getBoundingClientRect(); return r.left < x && r.right > x; });
      const r = card.getBoundingClientRect();
      return { id: card.dataset.galleryId, x, hover: r.top + r.height * 0.4, y: button.top + button.height / 2 };
    });
    await page.mouse.move(at.x, at.hover);
    await sleep(500);
    const seen = await page.evaluate((at) => {
      const card = document.querySelector(`#grid > .card[data-gallery-id="${at.id}"]`), hit = document.elementFromPoint(at.x, at.y);
      return { hovered: card.matches(':hover'), reaches: card.getBoundingClientRect().bottom > at.y + 10, drawn: card.contains(hit) ? 'the card' : hit?.dataset.slot ?? hit?.tagName };
    }, at);
    assert.deepEqual(seen, { hovered: true, reaches: true, drawn: 'the card' }, `${theme} ${mode}: the card is hovered, reaches past the button, and is what is drawn there`);
    await page.mouse.move(5, 5);
  }
  await context.close();
});

// The drawn scrollbars' library marks a box it measures by an attribute on it, each time it measures. No rule
// may answer that attribute for what the box holds: the page's own box is the document's root, and one such rule (in the
// library's sheet, for a state this build never sets) styled the whole page again twice per change of a page.
test('a drawn scrollbar\'s measuring styles its box again, never what the box holds', { skip: !chromePath() }, async () => {
  const page = await open(scaled[1], '/components', look('marshmallow', 'dark', DRAWN));
  await until(page, () => !!document.querySelector('html[data-overlayscrollbars-viewport]') && !!document.querySelector('.card'), null, { what: 'the page with its drawn scrollbar' });
  await sleep(800);
  const cdp = await page.createCDPSession();
  const styled = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (e.name === 'UpdateLayoutTree' && e.args?.elementCount != null) styled.push(e.args.elementCount); });
  await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
  const all = await page.evaluate(async () => {
    const name = 'data-overlayscrollbars-viewport', box = document.documentElement, was = box.getAttribute(name);
    for (let i = 0; i < 3; i++) {
      box.setAttribute(name, `${was} probing`); getComputedStyle(box).overflowY;
      box.setAttribute(name, was); getComputedStyle(box).overflowY;
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return document.querySelectorAll('*').length;
  });
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  assert.ok(styled.length > 0 && all > 1000, `style passes counted (${styled.length}) on a page of ${all} elements`);
  assert.ok(Math.max(...styled) < 50, `the largest style pass took ${Math.max(...styled)} of the page's ${all} elements`);
  await page.close();
});

// The sweep for what nobody listed: on the page of every component, each box that scrolls and is itself
// a rounded frame says how far its corners curve past its ends (--clear-t, --clear-b: corner-clear keeps
// the scrollbar that far off them).
test('every scrolling box that is its own rounded frame keeps its scrollbar out of its corners', { skip: !chromePath() }, async () => {
  for (const theme of ['classic', 'marshmallow']) {
    const page = await open(scaled[1], '/components', look(theme, 'dark', DRAWN));
    await until(page, () => !!document.querySelector('[data-slot="listbox"]') && !!document.querySelector('.card'), null, { what: 'the components' });
    await sleep(600);
    const left = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const s = getComputedStyle(el);
        if (!/auto|scroll/.test(s.overflowY) || el.closest('.scrollbar-host')) continue;
        const ends = [['top', Math.max(parseFloat(s.borderTopRightRadius), parseFloat(s.borderTopLeftRadius)), '--clear-t'], ['bottom', Math.max(parseFloat(s.borderBottomRightRadius), parseFloat(s.borderBottomLeftRadius)), '--clear-b']];
        for (const [end, radius, clear] of ends) {
          if (!(radius > 3)) continue;
          // (The box's own figure, worked out: a length a probe beside it takes as its height.)
          const probe = document.createElement('i');
          probe.style.cssText = `position:absolute;height:${s.getPropertyValue(clear).trim() || '0px'}`;
          document.body.append(probe);
          const cleared = parseFloat(getComputedStyle(probe).height) || 0;
          document.body.removeChild(probe);
          if (!(el.classList.contains('corner-clear') && cleared >= radius - 2.01)) out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className).split(' ').slice(0, 3).join('.')} ${end} rounded ${radius}px, cleared ${cleared}px`);
        }
      }
      return out;
    });
    assert.deepEqual(left, [], `${theme}: boxes that scroll in a rounded frame and say nothing of its corners`);
    await page.close();
  }
});

test('a switch\'s knob when on and a slider\'s thumb are white in every look and mode', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of LOOKS) {
    const page = await open(browser, '/components', look(theme, mode));
    await until(page, () => !!document.querySelector('[data-slot="slider-thumb"]') && !!document.querySelector('[data-slot="switch-thumb"][data-checked]'), null, { what: 'the knobs' });
    const knobs = await page.evaluate(() => ['[data-slot="slider-thumb"]', '[data-slot="switch-thumb"][data-checked]'].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor));
    assert.deepEqual(knobs, ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'], `${theme} ${mode}`);
    await page.close();
  }
});

test('a suggestion list scrolled to its end is spaced as at its start, and the drawn scrollbar ends clear of its corner', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of [['classic', 'dark'], ['marshmallow', 'dark'], ['mochi', 'dark']]) {
    // (The drawn bars are installed only where the browser shows scrollbars: a browser launched with them.)
    const page = await open(scaled[1], '/tasks', look(theme, mode, DRAWN), { width: 1280, height: 520 });
    await page.evaluate(async () => {
      const api = await import('/app/js/api.js');
      const c = new OffscreenCanvas(30, 42); c.getContext('2d').fillRect(0, 0, 30, 42);
      const blob = await c.convertToBlob({ type: 'image/png' });
      const gid = '1790000009101';
      await api.meta.put({ galleryId: gid, title: { english: 'Gallery of many tags', japanese: '', pretty: '' }, tags: Array.from({ length: 40 }, (_, k) => ({ type: 'tag', name: `apple ${k}`, url: '' })), numPages: 1 });
      await api.pages.put(gid, 1, blob);
    });
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await until(page, () => !!document.querySelector('#grid > .card') && !!document.querySelector('#searchBox'), null, { what: 'the library' });
    await page.click('#searchBox');
    await page.keyboard.type('a');
    await until(page, () => { const l = document.querySelector('#searchSuggest'); return !!l && l.scrollHeight > l.clientHeight && !!l.querySelector('.os-scrollbar-track'); }, null, { what: 'a suggestion list that scrolls, its bar drawn' });
    await sleep(300);
    // (What the list begins with: a heading or a row.)
    const start = await page.evaluate(() => { const l = document.querySelector('#searchSuggest'); const r = l.getBoundingClientRect(), o = [...l.children].find((c) => !c.classList.contains('scrollbar-host')).getBoundingClientRect(); return o.top - r.top; });
    await page.evaluate(() => { const l = document.querySelector('#searchSuggest'); l.scrollTop = l.scrollHeight; });
    await sleep(300);
    const end = await page.evaluate(() => { const l = document.querySelector('#searchSuggest'), r = l.getBoundingClientRect(), o = [...l.querySelectorAll('[data-slot="listbox-option"]')].at(-1).getBoundingClientRect(), t = l.querySelector('.os-scrollbar-track').getBoundingClientRect(), s = getComputedStyle(l);
      return { last: r.bottom - o.bottom, track: [t.top - r.top, r.bottom - t.bottom], radius: parseFloat(s.borderBottomRightRadius), rowRadius: parseFloat(getComputedStyle(l.querySelector('[data-slot="listbox-option"]')).borderTopLeftRadius), inset: parseFloat(s.paddingLeft) }; });
    const what = `${theme} ${mode}`;
    // (To half a pixel: where the rows' heights sum to a fraction, the scroll's end is a whole pixel.)
    assert.ok(Math.abs(end.last - start) <= 0.5, `${what}: the last row ends ${end.last}px from the list's end, the first starts ${start}px from its start`);
    // How far a corner of that rounding has curved off the straight side, `d` px from the list's end.
    const curved = (d) => (d >= end.radius ? 0 : end.radius - Math.sqrt(end.radius ** 2 - (end.radius - d) ** 2));
    assert.ok(Math.max(...end.track.map(curved)) < 0.25, `${what}: the bar's track ends ${end.track}px from the ends of a list rounded ${end.radius}px, where the corner is ${end.track.map((d) => curved(d).toFixed(3))}px off the side`);
    assert.ok(Math.abs(end.rowRadius - Math.max(5, end.radius - end.inset - 1)) <= 0.01, `${what}: a row ${end.inset}px inside a list rounded ${end.radius}px is rounded ${end.rowRadius}px`);
    await page.close();
  }
});
