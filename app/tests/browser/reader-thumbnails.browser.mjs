import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

// The thumbnails follow the reader lazily. Moving the strip yourself (a thumb clicked, the wheel over
// it) leaves it where you put it: as the reader moves, only the highlight moves. Once the reader
// carries the active page (the indicator, in the strip) to the strip's centre, the strip keeps it
// centred. A reader move that leaves the active thumb wholly out of view centres it at once.
const GALLERY = '1790000000401';
const PAGE_COUNT = 60;
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Thumbnails fixture' }, numPages: count });
    const canvas = new OffscreenCanvas(600, 850);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#789';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    for (let n = 1; n <= count; n++) await api.pages.put(gid, n, blob);
  }, { gid: GALLERY, count: PAGE_COUNT });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

async function reader(t, mode, at) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(mode => {
    localStorage.setItem('shiori:readerMode', JSON.stringify(mode));
    localStorage.setItem('shiori:readerFitMode', JSON.stringify('height'));
    localStorage.setItem('shiori:readerThumbsOpen', 'true');
    localStorage.setItem('shiori-reader-pin', '0');
  }, mode);
  await page.goto(`${origin}/reader?g=${GALLERY}&page=${at}`, { waitUntil: 'load' });
  await page.waitForFunction(() => [...document.querySelectorAll('#stripView img[src], #mainImg')].some(img => img.naturalWidth > 0));
  await until(page, () => document.querySelectorAll('#thumbStrip .thumb-item').length > 0 && document.querySelector('#thumbStrip .thumb-item.active'), null, { what: 'the thumbnails' });
  await settle(600);
  return page;
}

const settle = (ms = 400) => new Promise(resolve => setTimeout(resolve, ms));

// The strip's scroll, the active page, and how far what the strip follows is from its centre: the
// active thumb, or in the strip the indicator (hidden outside a scrub, so read from its placement).
const strip = page => page.evaluate(() => {
  const el = document.getElementById('thumbStrip');
  const r = el.getBoundingClientRect();
  const active = el.querySelector('.thumb-item.active');
  const a = active.getBoundingClientRect();
  const centre = el.scrollLeft + el.clientWidth / 2;
  const followed = document.getElementById('stripView').classList.contains('active')
    ? parseFloat(document.getElementById('thumbViewport').style.left) + active.offsetWidth / 2
    : active.offsetLeft + active.offsetParent.offsetLeft + active.offsetWidth / 2;   // (thumbs stand in a track)
  return {
    left: Math.round(el.scrollLeft),
    page: Number(active.dataset.idx) + 1,
    offCentre: Math.round(followed - centre),
    visible: a.right > r.left && a.left < r.right,
    whole: a.left >= r.left && a.right <= r.right,
    // How much of the strip shows beyond the followed thumb on either side, and half a thumb plus a gap.
    room: {
      right: Math.round(el.scrollLeft + el.clientWidth - (followed + active.offsetWidth / 2)),
      left: Math.round(followed - active.offsetWidth / 2 - el.scrollLeft),
    },
    halfAhead: Math.round(active.offsetWidth / 2 + parseFloat(getComputedStyle(el).columnGap)),
  };
});

const thumbPoint = (page, n) => page.$eval(`#thumbStrip .thumb-item[data-idx="${n - 1}"]`, el => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});

async function step(page, key, times = 1) {
  for (let i = 0; i < times; i++) { await page.keyboard.press(key); await settle(250); }
  await settle(400);
}

test('page mode: after a thumb is clicked, the strip waits for the page to reach the centre before following', { skip: !chromePath() }, async t => {
  const page = await reader(t, 'single', 30);
  const start = await strip(page);
  assert.equal(start.page, 30);
  assert.ok(Math.abs(start.offCentre) <= 2, `opened with page 30 centred, not ${start.offCentre}px off`);

  const p = await thumbPoint(page, 26);
  await page.mouse.click(p.x, p.y);
  await settle(500);
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 26 }, 'a click moves only the highlight');

  await step(page, 'ArrowRight');
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 27 }, 'no snap to the centre');
  await step(page, 'ArrowLeft', 2);
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 25 });

  await step(page, 'ArrowRight', 5);   // back on page 30, in the centre
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 30 });
  await step(page, 'ArrowRight', 2);   // from the centre on, it follows
  const following = await strip(page);
  assert.equal(following.page, 32);
  assert.ok(following.left > start.left && Math.abs(following.offCentre) <= 2, `page 32 kept centred (${following.offCentre}px off)`);
});

test('page mode: a move that leaves the active thumb out of view centres it at once', { skip: !chromePath() }, async t => {
  const page = await reader(t, 'single', 30);
  const box = await page.$eval('#thumbStrip', el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: 600 }); await settle(30); }
  await settle(600);
  const away = await strip(page);
  assert.equal(away.visible, false, 'wheeled the active thumb out of view');
  await page.mouse.move(640, 200);
  await page.keyboard.press('ArrowRight');
  await settle(100);
  const back = await strip(page);
  assert.equal(back.page, 31);
  assert.ok(Math.abs(back.offCentre) <= 2, `page 31 centred at once, not ${back.offCentre}px off`);
});

test('page mode: at the strip\'s start the strip stays put until the page reaches the centre', { skip: !chromePath() }, async t => {
  const page = await reader(t, 'single', 1);
  const start = await strip(page);
  assert.equal(start.left, 0);
  await step(page, 'ArrowRight', 3);
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: 0, page: 4 });
});

test('strip mode: after a thumb is clicked, reading on moves the indicator, and the strip follows from the centre', { skip: !chromePath() }, async t => {
  const page = await reader(t, 'strip', 30);
  const start = await strip(page);
  assert.ok(Math.abs(start.offCentre) <= 2, `opened with the indicator centred, not ${start.offCentre}px off`);

  const p = await thumbPoint(page, 27);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(() => !document.documentElement.classList.contains('reader-strip-gliding'));
  await settle(300);
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 27 }, 'the click glides the pages, not the strip');

  await step(page, 'ArrowRight');
  await page.waitForFunction(() => !document.documentElement.classList.contains('reader-strip-gliding'));
  assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: 28 }, 'a page step doesn\'t snap the strip to the centre');

  // Read on down a screen at a time: the strip holds still until the indicator reaches its centre,
  // then keeps it there.
  const trail = [];
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => scrollBy(0, innerHeight / 2));
    await settle(80);
    trail.push(await strip(page));
  }
  const reached = trail.findIndex(s => s.left !== start.left);
  assert.ok(trail[0].offCentre < 0 && reached > 1, `the strip held still at first: ${trail.map(s => s.left)}`);
  assert.ok(trail.slice(0, reached).every(s => s.offCentre <= 0), `while the indicator came up to the centre: ${trail.map(s => s.offCentre)}`);
  assert.ok(trail.slice(reached).every(s => Math.abs(s.offCentre) <= 2), `then kept it centred: ${trail.map(s => s.offCentre)}`);
});

test('strip mode: a scroll that leaves the active thumb out of view centres it at once', { skip: !chromePath() }, async t => {
  const page = await reader(t, 'strip', 30);
  const box = await page.$eval('#thumbStrip', el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: -600 }); await settle(30); }
  await settle(600);
  assert.equal((await strip(page)).visible, false, 'wheeled the active thumb out of view');
  await page.evaluate(() => scrollBy(0, 20));
  await settle(100);
  const back = await strip(page);
  assert.ok(back.visible && Math.abs(back.offCentre) <= 2, `the indicator centred at once, not ${back.offCentre}px off`);
});

// A click picks the page: the pages getting there carry the active page across the centre, but it's
// the click that moved it, so the strip doesn't start following.
for (const mode of ['single', 'strip']) {
  test(`${mode} mode: clicking a thumb left of the centre, then one right of it, leaves the strip where it is`, { skip: !chromePath() }, async t => {
    const page = await reader(t, mode, 30);
    const start = await strip(page);
    for (const n of [26, 34]) {
      const p = await thumbPoint(page, n);
      await page.mouse.click(p.x, p.y);
      await page.waitForFunction(() => !document.documentElement.classList.contains('reader-strip-gliding'));
      await settle(400);
      assert.deepEqual(pick(await strip(page), 'left', 'page'), { left: start.left, page: n });
    }
  });
}

// Off to one side and carried further out, the highlight pushes the strip ahead of it, half of the
// next thumb showing beyond it: it never leaves the strip, and the strip doesn't jump to centre it
// either. In the strip the push goes along with the pages, keeping that room the whole way.
for (const [mode, dir] of [['single', 1], ['single', -1], ['strip', 1], ['strip', -1]]) {
  test(`${mode} mode: carried ${dir > 0 ? 'right' : 'left'} past the strip's edge, the highlight pushes the strip along`, { skip: !chromePath() }, async t => {
    const page = await reader(t, mode, 30);
    const start = await strip(page);
    const p = await thumbPoint(page, 30 + dir * 6);
    await page.mouse.click(p.x, p.y);
    await page.waitForFunction(() => !document.documentElement.classList.contains('reader-strip-gliding'));
    await settle(400);
    const trail = [];
    for (let i = 0; i < 16; i++) {
      if (mode === 'strip') await page.evaluate(d => scrollBy(0, d * innerHeight / 2), dir);
      else await page.keyboard.press(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
      await settle(mode === 'strip' ? 90 : 220);
      trail.push(await strip(page));
    }
    await settle(500);
    const end = await strip(page);
    assert.ok(trail.every(s => s.visible), `the highlight stayed on the strip: ${trail.map(s => s.visible)}`);
    assert.ok(end.whole, 'and ends wholly in view');
    assert.ok((end.left - start.left) * dir > 0, `the strip was pushed along (${start.left} → ${end.left})`);
    assert.ok(Math.abs(end.offCentre) > 100, `pushed, not centred (${end.offCentre}px off centre)`);
    const side = dir > 0 ? 'right' : 'left';
    assert.ok(Math.abs(end.room[side] - end.halfAhead) <= 2, `half the next thumb shows ahead: ${end.room[side]}px of ${end.halfAhead}px`);
    if (mode === 'strip') {
      const pushing = trail.filter(s => s.left !== start.left).map(s => s.room[side]);
      assert.ok(pushing.length > 4 && pushing.every(r => Math.abs(r - end.halfAhead) <= 2), `the push kept pace with the pages: ${pushing}`);
    }
  });
}

// A held key flips pages as fast as it repeats: page flips are instant, and so is the strip — it
// keeps up with the page it follows, centred or pushed, and never more than a thumb behind.
for (const from of [30, 36]) {
  test(`page mode: holding a page key, the strip keeps up (${from === 30 ? 'centred' : 'pushing'})`, { skip: !chromePath() }, async t => {
    const page = await reader(t, 'single', 30);
    if (from !== 30) {
      const p = await thumbPoint(page, from);
      await page.mouse.click(p.x, p.y);
      await settle(400);
      await page.mouse.move(640, 200);
    }
    const thumb = await page.$eval('#thumbStrip .thumb-item', el => el.offsetWidth + parseFloat(getComputedStyle(el.closest('#thumbStrip')).columnGap));
    let worst = 0;
    for (let i = 0; i < 18; i++) {
      await page.keyboard.down('ArrowRight');   // repeats while held
      await settle(33);
      const s = await strip(page);
      assert.ok(s.visible, `page ${s.page} went out of view`);
      worst = Math.max(worst, from === 30 ? Math.abs(s.offCentre) : s.halfAhead - s.room.right);
    }
    await page.keyboard.up('ArrowRight');
    assert.ok(worst <= thumb + 1, `the strip fell ${worst}px behind (a thumb is ${thumb}px)`);
    await settle(600);
    const end = await strip(page);
    if (from === 30) assert.ok(Math.abs(end.offCentre) <= 2, `settled ${end.offCentre}px off centre`);
    else assert.ok(Math.abs(end.room.right - end.halfAhead) <= 2, `settled with ${end.room.right}px ahead`);
  });
}

const pick = (o, ...keys) => Object.fromEntries(keys.map(k => [k, o[k]]));

// Stored thumbnails (plans/reader-spec.md §1, §10): the overview's grid and the reader's strip show the one stored
// copy of each page (page-thumb-store.js), made once — whichever asks first — and read on every later visit.
const SHARED = '1790000000402', SHARED_COUNT = 24;
test('the strip and the overview share each page\'s stored thumbnail: none made again on a second visit', { skip: !chromePath() }, async t => {
  const seedPage = await openPage(browser, origin);
  await seedPage.goto(`${origin}/library`, { waitUntil: 'load' });
  await seedPage.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Stored thumbnails fixture' }, numPages: count });
    for (let n = 1; n <= count; n++) {
      const c = new OffscreenCanvas(600, 850);
      const x = c.getContext('2d');
      x.fillStyle = `hsl(${n * 23} 50% 50%)`; x.fillRect(0, 0, 600, 850);
      await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }));
    }
  }, { gid: SHARED, count: SHARED_COUNT });
  await seedPage.close();
  // One visit: the overview, then Read (a change of route), the strip open; the copies asked of the workers.
  async function visit() {
    const page = await openPage(browser, origin);
    t.after(() => page.close());
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('shiori:readerMode', JSON.stringify('strip'));
      localStorage.setItem('shiori:readerFitMode', JSON.stringify('height'));
      localStorage.setItem('shiori:readerThumbsOpen', 'true');
      const made = window.__made = [];
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (msg?.blob instanceof Blob && typeof msg.width === 'number') made.push({ width: msg.width, path: location.pathname });
        return post.call(this, msg, ...rest);
      };
    });
    await page.goto(`${origin}/overview?g=${SHARED}`, { waitUntil: 'load' });
    await until(page, (n) => [...document.querySelectorAll('#ovContent .ov-page img')].filter(i => i.getAttribute('src')).length === n, SHARED_COUNT, { what: 'every tile shown', timeout: 30000 });
    const tiles = await page.evaluate(() => [...new Set([...document.querySelectorAll('#ovContent .ov-page img')].map(i => i.dataset.width))]);
    await page.evaluate(() => document.getElementById('readStart').click());
    await until(page, (n) => [...document.querySelectorAll('#thumbStrip .thumb-item img')].filter(i => i.getAttribute('src') && i.naturalWidth > 0).length === n, SHARED_COUNT, { what: 'every thumb shown', timeout: 30000 });
    await settle(600);
    const made = await page.evaluate(() => window.__made);
    assert.deepEqual(page.problems, []);
    return { tiles, made };
  }
  // (The page's own cover is made too, at its own width: not a page thumbnail.)
  const pages = (made) => made.filter(m => m.width === 256);
  const first = await visit();
  assert.deepEqual(first.tiles, ['256'], 'the overview shows the stored width');
  assert.equal(pages(first.made).length, SHARED_COUNT, 'each page made once, for the overview and the reader both');
  assert.ok(first.made.every(m => m.width === 256 || m.width >= 480), JSON.stringify(first.made));
  const second = await visit();
  assert.deepEqual(pages(second.made), [], 'none made on a second visit');
});

// A long strip holds only the thumbs near its view (plans/reader-spec.md §10): a series of thousands of pages had
// thousands of thumbs laid out and hit-tested on every frame. Each thumb is where it would be with them all: its
// index × a thumb and a gap; the strip is as long as all of them; and it follows as it did.
const LONG = '1790000000403', LONG_COUNT = 1000;
test('a long strip holds only the thumbs near its view, each in its place, and follows as before', { skip: !chromePath() }, async t => {
  const seedPage = await openPage(browser, origin);
  await seedPage.goto(`${origin}/library`, { waitUntil: 'load' });
  await seedPage.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Long strip fixture' }, numPages: count });
    const c = new OffscreenCanvas(60, 85);
    c.getContext('2d').fillRect(0, 0, 60, 85);
    const blob = await c.convertToBlob({ type: 'image/png' });
    for (let n = 1; n <= count; n++) await api.pages.put(gid, n, blob);
  }, { gid: LONG, count: LONG_COUNT });
  await seedPage.close();
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('shiori:readerMode', JSON.stringify('single'));
    localStorage.setItem('shiori:readerThumbsOpen', 'true');
  });
  await page.goto(`${origin}/reader?g=${LONG}&page=500`, { waitUntil: 'load' });
  await until(page, () => document.querySelector('#thumbStrip .thumb-item.active'), null, { what: 'the thumbnails' });
  await settle(800);
  // `pitch`: the place of one thumb to the next, as the first look found it (null: found now).
  const held = (pitch = null) => page.evaluate((count, pitch) => {
    const strip = document.getElementById('thumbStrip'), items = [...strip.querySelectorAll('.thumb-item')];
    const z = strip.getBoundingClientRect().width / strip.offsetWidth;
    const w = items[0].getBoundingClientRect().width / z, gap = parseFloat(getComputedStyle(strip).columnGap);
    const track = strip.querySelector('.thumb-track').getBoundingClientRect();
    const at = (el) => (el.getBoundingClientRect().left - track.left) / z, idx = items.map(el => Number(el.dataset.idx));
    pitch ??= (at(items.at(-1)) - at(items[0])) / (idx.at(-1) - idx[0]);
    // Each thumb's left in the track against its index × the pitch; the thumbs on screen.
    const off = Math.max(...items.map((el, i) => Math.abs(at(el) - idx[i] * pitch)));
    const r = strip.getBoundingClientRect();
    const shown = items.filter(el => { const b = el.getBoundingClientRect(); return b.right > r.left && b.left < r.right; }).length;
    return { count: items.length, perView: Math.ceil(strip.clientWidth / (w + gap)), pitch, pitchOff: Math.abs(pitch - (w + gap)), off, shown,
      sorted: idx.every((v, i) => !i || v > idx[i - 1]), length: Math.abs(track.width / z - ((count - 1) * pitch + w)) };
  }, LONG_COUNT, pitch);
  const open = await held();
  assert.ok(open.pitchOff < 0.02, `a thumb and a gap apart (${open.pitch})`);
  assert.ok(open.count <= 3 * open.perView + 4, `${open.count} thumbs in the page, for ${open.perView} a view`);
  assert.ok(open.shown >= open.perView - 1, `the view is full of thumbs (${open.shown} of ${open.perView})`);
  assert.ok(open.off < 0.5, `each thumb at its index's place (${open.off}px off)`);
  assert.ok(open.length < 1, `the track is as long as every thumb (${open.length}px off)`);
  assert.ok(open.sorted, 'in page order');
  const start = await strip(page);
  assert.equal(start.page, 500);
  assert.ok(Math.abs(start.offCentre) <= 2, `page 500 centred, not ${start.offCentre}px off`);
  await step(page, 'ArrowRight', 12);
  const on = await strip(page);
  assert.equal(on.page, 512);
  assert.ok(on.visible && Math.abs(on.offCentre) <= 2, `page 512 kept centred (${on.offCentre}px off)`);
  // A jump to the end: the strip goes there at once, its thumbs with it.
  await page.keyboard.press('End');
  await settle(600);
  const end = await strip(page);
  assert.equal(end.page, LONG_COUNT);
  assert.ok(end.whole, 'the last thumb whole in view');
  const there = await held(open.pitch);
  assert.ok(there.count <= 3 * there.perView + 4 && there.shown >= there.perView - 1 && there.off < 0.5 && there.sorted, JSON.stringify(there));
  // A wheel over the strip takes it away from the active thumb, which stays in the page, its highlight on.
  const box = await page.$eval('#thumbStrip', el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: -2000 }); await settle(30); }
  await settle(600);
  const away = await held(open.pitch);
  assert.ok(away.count <= 3 * away.perView + 5 && away.shown >= away.perView - 1, JSON.stringify(away));
  assert.equal((await strip(page)).visible, false);
  await page.mouse.move(640, 200);
  await page.keyboard.press('ArrowLeft');
  await settle(200);
  const back = await strip(page);
  // (centred as far as the strip's end allows)
  assert.ok(back.page === LONG_COUNT - 1 && back.whole && back.room.right <= back.halfAhead * 3, `snapped back to the active thumb (${JSON.stringify(back)})`);
});
