// ui-progress.browser.mjs — Progress and Meter (src/components/ui/progress.tsx) as /components shows
// them: a progressbar with its value, range and name, and none of a value when it has no figure; a
// job's fill in the second accent, the success colour once done; with no figure, F22's one motion (a
// block 35% wide travelling from off the start to off the end in 1.2s, at an even pace), resting at
// the start when less motion is asked for; a job's track the look's (--job-track: the line in a dark
// look, a dark one in a light look, where the fill stays the yellow), a dialog's the line; the shares
// easing as each bar's width did; a translation's pages uploaded and read as tones behind the fill;
// every leading end round, and no colour showing around another's edge (read from the pixels, at a true
// device scale); Meter a meter, drawn as Chromium drew one.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, launch, until } from './harness.mjs';
import { componentsPage, spec, textMotion, tokens } from './specimens.mjs';

let server, origin, browser;
const scaled = {};
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  for (const scale of [1, 1.5]) {
    scaled[scale] = await puppeteer.launch({ executablePath: chromePath(), headless: true, defaultViewport: null,
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1280,900', `--force-device-scale-factor=${scale}`] });
  }
});
after(async () => { await browser?.close(); for (const b of Object.values(scaled)) await b.close(); server?.close(); });

const aria = (page, sel) => page.$eval(sel, (el) => ['role', 'aria-label', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax', 'aria-valuetext'].map((a) => el.getAttribute(a)));
// A bar as it is set: its box, its two colours as the browser reads them, its shares (finished, read,
// uploaded) and how they ease; its stretches' round ends, the furthest first (which, where it starts and
// how wide it is, in px, its colour, its corner); and its indicator, which holds the share.
const bar = (page, sel) => page.$eval(sel, (el) => {
  el.scrollIntoView({ block: 'center' });
  const s = getComputedStyle(el), t = el.getBoundingClientRect(), f = el.querySelector('[data-slot="progress-indicator"]'), fs = getComputedStyle(f);
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgb = (colour) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1); const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data; return `rgb(${r}, ${g}, ${b})`; };
  const share = (name) => +parseFloat(s.getPropertyValue(name)).toFixed(2);
  const ends = [...el.querySelectorAll('[data-slot="progress-end"]')].map((end) => { const r = end.getBoundingClientRect(), look = getComputedStyle(end); return [end.dataset.end, +(r.left - t.left).toFixed(2), +r.width.toFixed(2), r.height, rgb(look.backgroundColor), look.borderTopRightRadius, end.getAttribute('aria-hidden')]; });
  return { width: t.width, height: t.height, radius: s.borderTopLeftRadius, fill: rgb(s.getPropertyValue('--bar-fill')), track: rgb(s.getPropertyValue('--bar-track')),
    done: share('--bar-done'), read: share('--bar-read'), sent: share('--bar-sent'), ends, eases: [s.transitionProperty, s.transitionDuration], parts: el.children.length - ends.length,
    indicator: [f.style.width, f.hasAttribute('data-done'), fs.backgroundColor, fs.backgroundImage] };
});
const NOTHING = ['rgba(0, 0, 0, 0)', 'none'];
const SHARES = '--bar-done, --bar-read, --bar-sent';

test('a progressbar with its value, range and name; a job in the second accent, done in the success colour; a dialog\'s in the brand colour', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const { line: LINE, track: TRACK } = await tokens(page, { line: '--border', track: '--job-track' });
  assert.deepEqual(await aria(page, spec('prog', 'job')), ['progressbar', 'Downloading', '40', '0', '100', '40%']);
  const job = await bar(page, spec('prog', 'job'));
  assert.deepEqual([job.done, job.height, job.fill, job.track, job.radius], [40, 3, 'rgb(255, 209, 102)', TRACK, '2px']);
  assert.equal(TRACK, LINE, 'a dark look\'s job track is its line');
  assert.deepEqual(job.eases, [SHARES, '0.25s'], 'its shares ease as a job bar\'s width did');
  assert.deepEqual(job.ends, [['done', +(job.width * 0.4 - 3).toFixed(2), 3, 3, job.fill, '2px', 'true']], 'its fill ends round: a box as wide as the bar is tall, up to the share, with the bar\'s corners, not read out');
  assert.deepEqual(job.indicator, ['40%', false, ...NOTHING], 'the bar draws itself: its indicator holds the share and draws nothing');
  const done = await bar(page, spec('prog', 'job', 'on'));
  assert.deepEqual([done.done, done.fill, done.indicator[1]], [100, 'rgb(6, 214, 160)', true]);
  assert.deepEqual(await aria(page, spec('notice-bar', 'accent')), ['progressbar', 'Restoring', '1', '0', '3', '33%']);
  const dialog = await bar(page, spec('notice-bar', 'accent'));
  assert.deepEqual([dialog.done, dialog.height, dialog.fill, dialog.track, dialog.radius], [33.33, 6, 'rgb(237, 39, 84)', LINE, '999px']);
  assert.deepEqual(dialog.ends.map(([which, , wide, tall, colour]) => [which, wide, tall, colour]), [['done', 6, 6, dialog.fill]], 'a dialog\'s fill ends in a half circle');
  assert.deepEqual(dialog.eases, [SHARES, '0.2s'], 'a dialog\'s ease as its width did');
  assert.deepEqual(await textMotion(page, '[data-section="progress"]'), []);
  assert.deepEqual(page.problems, []);
});

// A bar's picture, read from the screen: the page's colour beside it, the colour in the middle of each
// of its stretches (finished, read, uploaded, left to go), and, for every pixel of a stretch, how far
// its colour stands from a mix of that stretch's colour and the page's (which is all a rounded or
// half-covered pixel of it may be: any other colour there has come through from underneath).
// Each stretch's round end (half the bar's height, unless it ends with the bar) is read apart, as
// `ends`: there the stretch lies over the one after it, so a pixel is a mix of those two (in the rows
// wholly inside the bar), and `round` says how much further the stretch reaches in the row where it
// reaches furthest than in the row where it reaches least, in device pixels: nothing for a straight end.
// (A row the bar only half covers counts too, by how much of it the bar covers: at some scales the
// rounding is all in those rows.)
async function picture(page, sel, shares) {
  const at = await page.$eval(sel, (el) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, dpr: devicePixelRatio }; });
  const clip = { x: Math.floor(at.x) - 2, y: Math.floor(at.y) - 2, width: Math.ceil(at.width) + 4, height: Math.ceil(at.height) + 4 };
  const png = await page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false });
  return page.evaluate(async (png, at, clip, shares) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height), scale = width / clip.width;
    const pixel = (i, j) => [0, 1, 2].map((c) => data[(j * width + i) * 4 + c]);
    const ground = pixel(0, 0);
    // How far a colour is from the nearest mix of two others.
    const off = (p, a, b) => { const d = b.map((v, c) => v - a[c]), n = d.reduce((sum, v) => sum + v * v, 0), k = n ? Math.max(0, Math.min(1, p.reduce((sum, v, c) => sum + (v - a[c]) * d[c], 0) / n)) : 0; return Math.hypot(...p.map((v, c) => v - a[c] - k * d[c])); };
    const edges = [0, ...shares.map((share) => at.width * share / 100), at.width], middle = Math.floor((at.y - clip.y + at.height / 2) * scale);
    const column = (x) => (at.x - clip.x + x) * scale;
    // The columns a stretch's round end may touch (a device pixel more each side); none where the stretch ends with the bar.
    const turn = (z) => (z + 2 < edges.length && edges[z + 1] < at.width ? [Math.floor(column(edges[z + 1] - Math.min(at.height, edges[z + 1]) / 2)) - 1, Math.ceil(column(edges[z + 1])) + 1] : null);
    const stretches = [];
    for (let z = 0; z + 1 < edges.length; z++) {
      // (Where no end is: a device pixel's width in, the pixel a boundary crosses being either side's.)
      const from = z && turn(z - 1) ? turn(z - 1)[1] : Math.ceil(column(edges[z])) + (z ? 1 : 0), to = turn(z) ? turn(z)[0] : Math.floor(column(edges[z + 1])) - (z + 2 < edges.length ? 1 : 0);
      if (to - from < 2) { stretches.push(null); continue; }
      const centre = Math.floor((from + to) / 2), colour = pixel(centre, middle);
      let worst = 0;
      for (let i = from; i < to; i++) for (let j = 0; j < height; j++) worst = Math.max(worst, off(pixel(i, j), ground, colour));
      stretches.push({ colour, centre, worst: +worst.toFixed(1) });
    }
    const ends = [], top = Math.ceil((at.y - clip.y) * scale - 0.01), bottom = Math.floor((at.y - clip.y + at.height) * scale + 0.01);
    // How far along the way from one colour to another a third stands (0 at the first, 1 at the second).
    const along = (p, a, b) => { const d = b.map((v, c) => v - a[c]), n = d.reduce((sum, v) => sum + v * v, 0); return n ? p.reduce((sum, v, c) => sum + (v - a[c]) * d[c], 0) / n : 0; };
    for (let z = 0; z + 2 < edges.length; z++) {
      const own = stretches[z]?.colour, behind = stretches.slice(z + 1).find(Boolean)?.colour, columns = turn(z);
      if (!own || !behind || !columns) continue;
      const end = { of: z, worst: 0 }, reach = [];
      for (let j = 0; j < height; j++) {
        // How much of this row the bar covers, read where the stretch is nothing but its own colour;
        // then, of each pixel at the end, how much is the stretch's colour, the rest the one behind it.
        const covered = along(pixel(stretches[z].centre, j), ground, own);
        if (covered < 0.3) continue;
        let run = 0;
        for (let i = columns[0]; i < columns[1]; i++) {
          const p = pixel(i, j);
          if (j >= top && j < bottom) end.worst = Math.max(end.worst, +off(p, own, behind).toFixed(1));
          run += 1 - Math.max(0, Math.min(1, along(p.map((v, c) => (v - ground[c] * (1 - covered)) / covered), own, behind)));
        }
        reach.push(run);
      }
      end.round = +(Math.max(...reach) - Math.min(...reach)).toFixed(2);
      ends.push(end);
    }
    let outside = 0;
    for (let i = 0; i < width; i++) outside = Math.max(outside, off(pixel(i, 0), ground, ground), off(pixel(i, height - 1), ground, ground));
    return { ground, stretches, ends, outside, scale };
  }, png, at, clip, shares);
}
async function componentsIn(t, scale, theme, mode) {
  // (Not the harness's page: setting a viewport puts the scale back to 1.)
  const page = await scaled[scale].newPage();
  t.after(() => page.close());
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument((stored) => { for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value); }, { 'shiori-theme': theme, 'shiori-mode': mode });
  await page.goto(`${origin}/components`, { waitUntil: 'load' });
  await until(page, () => document.title === 'Shiori — Components' && !!document.querySelector('[data-specimen]'), undefined, { what: 'the components page' });
  await page.evaluate(() => document.fonts.ready);
  await page.bringToFront();
  assert.deepEqual(await page.evaluate(() => [devicePixelRatio, document.documentElement.dataset.theme, document.documentElement.dataset.mode]), [scale, theme, mode], 'the browser at the scale and the look asked for');
  return page;
}

// A translation's bar: its pages uploaded, then read, lie behind those finished (the fill), each a share
// of the bar. Their colours are read from the screen and placed between the track's and the fill's: how
// far along that line each stands is the relation, whatever the look's two colours are.
test('a translation\'s bar: the pages uploaded and read lie behind those finished, in tones between the track and the fill', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  assert.deepEqual(await aria(page, spec('prog', 'job-layers')), ['progressbar', 'Translating', '20', '0', '100', '20%'], 'its value is the pages finished');
  for (const variant of ['job-layers', 'job-layers-card']) {
    const set = await bar(page, spec('prog', variant));
    assert.deepEqual([set.done, set.read, set.sent], [20, 50, 80], `${variant}: finished, read, uploaded`);
    assert.deepEqual(set.ends.map(([which, left, wide]) => [which, +((left + wide) / set.width * 100).toFixed(1), wide]), [['sent', 80, 3], ['read', 50, 3], ['done', 20, 3]], `${variant}: each ends round where its share does, the nearer over the further`);
    const { stretches } = await picture(page, spec('prog', variant), [20, 50, 80]);
    const [fill, read, uploaded, track] = stretches.map((s) => s.colour);
    const channel = [0, 1, 2].reduce((best, i) => (Math.abs(fill[i] - track[i]) > Math.abs(fill[best] - track[best]) ? i : best), 0);
    const along = (colour) => +((colour[channel] - track[channel]) / (fill[channel] - track[channel])).toFixed(2);
    assert.deepEqual([`rgb(${fill.join(', ')})`, `rgb(${track.join(', ')})`], [set.fill, set.track], `${variant}: the fill first, the track last`);
    assert.ok(along(uploaded) >= 0.2 && along(read) - along(uploaded) >= 0.2 && 1 - along(read) >= 0.2, `${variant}: track, uploaded, read and fill stand apart (${along(uploaded)}, ${along(read)} of the way from track to fill)`);
  }
  assert.equal((await bar(page, spec('prog', 'job-layers-card'))).width, 180, 'at a library card\'s width');
  const done = await bar(page, spec('prog', 'job-layers', 'on'));
  assert.deepEqual([done.done, done.read, done.sent, done.ends.filter(([, , wide]) => wide > 0).map(([which]) => which)], [100, 0, 0, ['done']], 'once done, the fill alone');
  const plain = await bar(page, spec('prog', 'job'));
  assert.deepEqual([plain.read, plain.sent, plain.ends.length], [0, 0, 1], 'a job that counts no stages has none');
  assert.deepEqual(await textMotion(page, '[data-section="progress"]'), []);
  assert.deepEqual(page.problems, []);
});

// The owner, 2026-12-11: the colour behind never comes through, and every leading end is round.
// A fill laid over a rounded track showed the track around the fill's corners (both smoothed at the same
// edge). Each stretch of the bar may only be its own colour, or that colour mixed with the page where
// the bar's rounding or a half pixel thins it; a stretch's round end, its colour mixed with the one behind.
test('no colour shows around another\'s: every pixel of a bar is its stretch\'s colour or that thinned into the page, in every look, dark and light, at 100% and 150%', { skip: !chromePath() }, async (t) => {
  const light = (colour) => { const [r, g, b] = colour.match(/[\d.]+/g).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const scale of [1, 1.5]) for (const theme of ['classic', 'marshmallow', 'mochi']) for (const mode of ['dark', 'light']) {
    const page = await componentsIn(t, scale, theme, mode);
    const { track: TRACK, fill: FILL, button: BUTTON } = await tokens(page, { track: '--job-track', fill: '--warning-fill', button: ['background-color', '--warning-fill'] });
    const job = await bar(page, spec('prog', 'job'));
    assert.deepEqual([job.fill, job.track], [BUTTON, TRACK], `${theme} ${mode}: a job's fill is the yellow a filled button has, on the look's job track`);
    assert.ok(contrast(FILL, TRACK) >= 4.5, `${theme} ${mode}: the fill stands out from its track (${contrast(FILL, TRACK).toFixed(1)} to 1)`);
    if (theme === 'classic' && mode === 'light') assert.deepEqual([FILL, TRACK], ['rgb(255, 209, 102)', 'rgb(63, 63, 70)'], 'Classic light: the yellow on the dark track the owner chose');
    for (const [sel, shares] of [[spec('prog', 'job'), [40]], [spec('prog', 'job', 'on'), [100]], [spec('prog', 'job-layers'), [20, 50, 80]], [spec('prog', 'job-layers-card'), [20, 50, 80]], [spec('notice-bar', 'accent'), [100 / 3]]]) {
      const seen = await picture(page, sel, shares);
      assert.equal(seen.scale, scale, 'read at the true scale');
      assert.equal(seen.outside, 0, `${theme} ${mode} ${scale}: ${sel}: the page beside it is one colour`);
      assert.equal(seen.ends.length, shares.filter((share) => share < 100).length, `${theme} ${mode} at ${scale}: ${sel}: an end read for each stretch that stops short of the bar's`);
      for (const end of seen.ends) {
        assert.ok(end.worst <= 3, `${theme} ${mode} at ${scale}: ${sel}: the round end of stretch ${end.of} has a pixel ${end.worst} off its colour and the one behind it`);
        assert.ok(end.round >= 0.2, `${theme} ${mode} at ${scale}: ${sel}: stretch ${end.of} ends round (its middle reaches ${end.round} of a device pixel further than its edge)`);
      }
      for (const [index, stretch] of seen.stretches.entries()) if (stretch) assert.ok(stretch.worst <= 3, `${theme} ${mode} at ${scale}: ${sel}: stretch ${index} (${stretch.colour}) has a pixel ${stretch.worst} off its own colour and the page's (${seen.ground})`);
    }
  }
});

test('with no figure: no value, and a block 35% wide travels across from off the start to off the end in 1.2s', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  for (const sel of [spec('prog', 'job-unknown'), spec('lf-bar', 'job-unknown'), spec('notice-bar', 'accent-unknown')]) {
    const [role, , now, , , text] = await aria(page, sel);
    assert.deepEqual([role, now, text], ['progressbar', null, null], `${sel}: a progressbar with no value and no words for one`);
    const travel = await page.$eval(sel, (el) => {
      const f = el.querySelector('[data-slot="progress-indicator"]'), [a] = f.getAnimations(), t = el.getBoundingClientRect();
      const at = (ms) => { a.currentTime = ms; const r = f.getBoundingClientRect(); return [+((r.left - t.left) / t.width).toFixed(2), +((r.right - t.left) / t.width).toFixed(2)]; };
      a.pause();
      const timing = a.effect.getComputedTiming();
      return { name: a.animationName, duration: timing.duration, iterations: timing.iterations === Infinity ? 'endless' : timing.iterations, easing: timing.easing, start: at(0), middle: at(600), end: at(1199.99) };
    });
    assert.deepEqual([travel.name, travel.duration, travel.iterations, travel.easing], ['progress-travel', 1200, 'endless', 'linear'], sel);
    assert.deepEqual(travel.start, [-0.35, 0], 'off the start');
    assert.deepEqual(travel.middle, [0.33, 0.68], 'half way at half time (-35% → 101.5%): an even pace');
    assert.ok(travel.end[0] >= 1, `off the end (${travel.end})`);
  }
  const ground = (sel) => page.$eval(sel, (el) => getComputedStyle(el.querySelector('[data-slot="progress-indicator"]')).backgroundImage);
  assert.match(await ground(spec('prog', 'job-unknown')), /^linear-gradient\(90deg, rgba\(0, 0, 0, 0\), rgb\(255, 209, 102\), rgba\(0, 0, 0, 0\)\)$/, 'a job\'s block soft-edged');
  assert.equal(await ground(spec('notice-bar', 'accent-unknown')), 'none', 'a dialog\'s solid');
  const solid = await page.$eval(spec('notice-bar', 'accent-unknown'), (el) => getComputedStyle(el.querySelector('[data-slot="progress-indicator"]')).backgroundColor);
  assert.equal(solid, 'rgb(237, 39, 84)', 'in the brand colour');
  for (const sel of [spec('prog', 'job-unknown'), spec('notice-bar', 'accent-unknown')]) assert.equal((await bar(page, sel)).done, 0, `${sel}: the bar itself all track`);
  assert.deepEqual(page.problems, []);
});

test('with less motion asked for, the block rests at the start', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const at = await page.$eval(spec('prog', 'job-unknown'), (el) => new Promise((done) => setTimeout(() => {
    const f = el.querySelector('[data-slot="progress-indicator"]'), r = f.getBoundingClientRect(), t = el.getBoundingClientRect();
    done([f.getAnimations().filter((a) => a.playState === 'running').length, r.left - t.left, +(r.width / t.width).toFixed(3)]);
  }, 100)));
  assert.deepEqual(at, [0, 0, 0.35]);
});

test('a meter: its value and name, a 10px pill in a 20px box in Chromium\'s meter colours', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const sel = spec('meter', 'meter');
  assert.deepEqual(await aria(page, sel), ['meter', 'Model A seconds per page', '6', '0', '10', '60%']);
  const look = await page.$eval(sel, (el) => {
    const track = el.querySelector('[data-slot="meter-track"]'), f = el.querySelector('[data-slot="meter-indicator"]');
    const b = el.getBoundingClientRect(), tr = track.getBoundingClientRect(), fr = f.getBoundingClientRect(), ts = getComputedStyle(track);
    return { box: b.height, track: [tr.top - b.top, tr.height, ts.borderTopColor, ts.backgroundColor, ts.borderTopLeftRadius], fill: [+(fr.width / (tr.width - 2)).toFixed(3), fr.height, getComputedStyle(f).backgroundColor] };
  });
  assert.deepEqual(look, { box: 20, track: [5, 10, 'rgb(133, 133, 133)', 'rgb(59, 59, 59)', '999px'], fill: [0.6, 8, 'rgb(116, 179, 116)'] });
});
