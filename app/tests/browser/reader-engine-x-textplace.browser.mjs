// reader-engine-x-textplace.browser.mjs — text drawn in its place from the first frame it shows (the owner,
// 2026-12-18: while scrolling, a page's text first shows slightly out of place, then settles). Study mode's text
// (black, some of it outlined, over a white page: the owner's own kind), horizontal at 8 to 32 page px and vertical
// Japanese at 9 and 12, a different text on every page; the strip scrolled by the wheel at some 2400 px a second from
// a reader just opened, every frame the window shows read (the screencast, lossless). Each glyph (a connected blot of
// ink) is placed against its page (marks in the page's picture give the page and where on it), and its place in the
// first frame it shows is held against its place at rest, read afterwards: no glyph further than a quarter of a
// device px from it. The reader's own engine is run the same way and its figures told beside engine X's.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000987', N = 10;
let server, origin, browser, an;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, N }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(GID)) return;
    let s = 11;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const WORDS = 'the quick brown fox jumps over lazy dog what are you doing here senpai wait for me I never said that hey listen this is our school festival'.split(' ');
    const KANA = '生徒会長書記読日本語学校先輩後あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
    const words = (n) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ');
    const kana = (n) => Array.from({ length: n }, () => KANA[Math.floor(rnd() * KANA.length)]).join('');
    await api.meta.put({ galleryId: GID, title: { english: 'Engine X text place fixture' }, numPages: N, translated: true });
    for (let k = 1; k <= N; k++) {
      // (the page white; down its left side a mark every 230 px: a red square, then seven bits in yellow, the page's
      // number in four and the mark's in three)
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 1150);
      for (let j = 0; j < 5; j++) {
        const y = 20 + 230 * j;
        g.fillStyle = '#f00'; g.fillRect(20, y, 16, 16);
        g.fillStyle = '#ff0';
        for (let b = 0; b < 7; b++) if (((k | (j << 4)) >> b) & 1) g.fillRect(44 + 18 * b, y + 2, 12, 12);
      }
      const pg = await c.convertToBlob({ type: 'image/png' });
      await api.pages.put(GID, k, pg);
      // (horizontal balloons from 8 to 32 page px, every other one outlined in white; two of vertical Japanese)
      const bubbles = [[8, 0.03], [10, 0.11], [12, 0.2], [14, 0.3], [20, 0.41], [32, 0.53]].map(([fs, y], n) => ({
        box: { x: 0.3, y, w: 0.6, h: 0.075 }, region: { x: 0.3, y, w: 0.6, h: 0.075 }, tr: words(fs < 20 ? 8 : 4), src: 'やあ',
        style: { fontSize: fs, fg: [0, 0, 0], ...(n % 2 ? { strokeWidth: fs * 0.15, bg: [255, 255, 255] } : {}) } }));
      for (const [fs, x] of [[9, 0.3], [12, 0.6]]) bubbles.push({ box: { x, y: 0.66, w: 0.28, h: 0.3 }, region: { x, y: 0.66, w: 0.28, h: 0.3 }, tr: kana(40), src: kana(40),
        style: { fontSize: fs, srcFontSize: fs, dir: 'v', fg: [0, 0, 0] } });
      await api.derived.putStudy(GID, k, { bg: pg, page: { w: 800, h: 1150 }, bubbles });
    }
  }, { GID, N });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

// A frame read: each mark (its page, which of the page's marks, its centre in the frame), and each blot of ink on a
// page (connected pixels darker than mid-grey's lightest, weighted by how dark) as [page, x, y, mass, and the mark
// it is read from: its centre and which], x and y its centre in the frame. Blots touching the frame's edges or what
// lies over the pages (the bars along its top, bottom and right) left out.
async function read(frames) {
  return an.evaluate(async (frames) => {
    const out = [];
    for (const b64 of frames) {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const w = bmp.width, h = bmp.height, o = new OffscreenCanvas(w, h).getContext('2d'); o.drawImage(bmp, 0, 0);
      const d = o.getImageData(0, 0, w, h).data;
      const red = (i) => d[i] > 200 && d[i + 1] < 80 && d[i + 2] < 80;
      const yellow = (i) => d[i] > 200 && d[i + 1] > 200 && d[i + 2] < 80;
      // (marks: the red squares, whole)
      const seen = new Uint8Array(w * h), marks = [];
      const blob = (x0, y0, inBlob, weight) => {
        const st = [y0 * w + x0]; seen[y0 * w + x0] = 1;
        let m = 0, sx = 0, sy = 0, x1 = x0, x2 = x0, y1 = y0, y2 = y0, n = 0;
        while (st.length) {
          const p = st.pop(), x = p % w, y = (p - x) / w, wt = weight(p * 4);
          m += wt; sx += wt * x; sy += wt * y; n++;
          if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx, Y = y + dy;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const q = Y * w + X;
            if (!seen[q] && inBlob(q * 4)) { seen[q] = 1; st.push(q); }
          }
        }
        return { m, x: sx / m, y: sy / m, x1, x2, y1, y2, n };
      };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (seen[p] || !red(p * 4)) continue;
        const b = blob(x, y, red, () => 1);
        const bw = b.x2 - b.x1 + 1, bh = b.y2 - b.y1 + 1;
        if (b.x1 === 0 || b.y1 === 0 || b.x2 === w - 1 || b.y2 === h - 1 || bw < 6 || Math.abs(bw - bh) > 1 || b.n < bw * bh * 0.8) continue;   // (whole, and square: not the bar's red)
        const s = (b.x2 - b.x1 + 1) / 16;   // (device px a page px)
        let id = 0;
        for (let k = 0; k < 7; k++) { const X = Math.round(b.x1 + (44 - 20 + 18 * k + 6) * s), Y = Math.round(b.y1 + 8 * s); if (X < w && Y < h && yellow((Y * w + X) * 4)) id |= 1 << k; }
        const page = id & 15, j = id >> 4;
        // (the page's top-left in the frame, near enough to tell its box: the mark's centre less its place on the page)
        marks.push({ page, j, s, cx: b.x, cy: b.y, x0: b.x - 28 * s, y0: b.y - (28 + 230 * j) * s });
      }
      // (ink: dark pixels, by how dark; the reader's ground and the gaps between pages are dark too, so only pixels
      // inside a page's box, read from its marks)
      const boxes = marks.map((k) => ({ ...k, x1: k.x0 + 2, x2: k.x0 + 800 * k.s - 2, y1: k.y0 + 2, y2: k.y0 + 1150 * k.s - 2 }));
      const boxAt = (x, y) => boxes.find((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2);
      const dark = (i) => 255 - Math.max(d[i], d[i + 1], d[i + 2]);
      const ink = (i) => { const p = i / 4, x = p % w, y = (p - x) / w; return dark(i) > 40 && !!boxAt(x, y); };
      const blots = [];
      for (let y = 50; y < h - 70; y++) for (let x = 0; x < w - 140; x++) {
        const p = y * w + x;
        if (seen[p] || !ink(p * 4)) continue;
        const b = blob(x, y, ink, dark), k = boxAt(x, y);
        if (b.x1 <= 0 || b.y1 <= 50 || b.x2 >= w - 140 || b.y2 >= h - 70 || b.x - k.x0 < 160 * k.s) continue;   // (cut, or the marks' own bits)
        blots.push([k.page, b.x, b.y, Math.round(b.m), k.cx, k.cy, k.j]);
      }
      out.push({ marks, blots });
    }
    return out;
  }, frames);
}

async function run(t, x) {
  const page = await openPage(browser, origin);
  t.after(() => page.close());
  await page.evaluateOnNewDocument((x) => {
    window.__rxTest = true;
    localStorage.setItem('shiori:readerEngineX', String(x));
    localStorage.setItem('shiori-reader-nav', 'side');
    localStorage.setItem('shiori:readerMode', '"strip"');
    localStorage.setItem('shiori:readerFitMode', '"off"');
    localStorage.setItem('shiori:readerPageZoom', '1');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', '"study"');
    localStorage.setItem('shiori:readerStudyOriginal', '"text"');   // (the original's text set by the reader, every balloon shown)
    localStorage.setItem('shiori:readerProgressPosition', '"bottom"');
    localStorage.setItem('shiori-reader-pin', '0');
    localStorage.setItem('shiori:readerDim', '0');
    localStorage.setItem('shiori:readerSmoothScroll', 'false');
    localStorage.setItem('shiori:customScrollbar', 'false');
  }, x);
  await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), x, x ? 'engine X runs' : 'the reader\'s own engine runs');
  await page.mouse.move(12, 450);   // (off the balloons: no hover ring at rest over the glyphs)
  await sleep(2500);
  if (process.env.TP_DUMP && x) await page.evaluate(() => window.__rx.wordsAt(true));
  // scrolled, every frame (from a reader just opened: the pages further on, their text, met for the first time)
  const cdp = await page.createCDPSession(), frames = [];
  cdp.on('Page.screencastFrame', async (e) => { frames.push(e.data); try { await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }); } catch {} });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await sleep(300);
  for (let k = 0; k < 160; k++) { await page.mouse.wheel({ deltaY: 60 }); await sleep(25); }
  await sleep(1500);
  await cdp.send('Page.stopScreencast');
  // then at rest, back up a step at a time: every glyph's place, settled
  const rest = [];
  for (let k = 0; k < 40; k++) {
    rest.push(await page.screenshot({ type: 'png', encoding: 'base64' }));
    if (await page.evaluate(() => scrollY <= 0)) break;
    await page.mouse.wheel({ deltaY: -450 });
    await sleep(900);
  }
  if (process.env.TP_DUMP && x) {
    const w = await page.evaluate(async () => { window.__rxWords = null; window.__rx.wordsAt(); for (let k = 0; k < 50 && !window.__rxWords; k++) await new Promise((r) => setTimeout(r, 50)); window.__rxDump = null; window.__rx.dump(); for (let k = 0; k < 50 && !window.__rxDump; k++) await new Promise((r) => setTimeout(r, 50)); return { ...window.__rxWords, swaps: window.__rxDump.swaps, tier: window.__rx.tier }; });
    const last = new Map(w.last), g = {};
    for (const [k, f] of w.first) { const l = last.get(k); if (!l) continue; const key = `${f[3]} ${f[2]}->${l[2]} dy ${(f[1] - l[1]).toFixed(2)} dx ${(f[0] - l[0]).toFixed(2)}`; g[key] = (g[key] || 0) + 1; }
    t.diagnostic(`engine log (${w.tier}, swaps ${w.swaps}): ${Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, n]) => `${k}: ${n}`).join('; ')}`);
  }
  const got = await read(frames), still = await read(rest);
  // (each blot placed against its page's top-left, device px, from its mark: the pages' scale read from the marks'
  // spacing, 230 page px, over every frame (a mark's own width, whole px, is up to a px a mark off it))
  const sc = [];
  for (const f of [...got, ...still]) for (const a of f.marks) for (const b of f.marks) if (a.page === b.page && b.j > a.j) sc.push((b.cy - a.cy) / (230 * (b.j - a.j)));
  sc.sort((a, b) => a - b);
  const S = sc[sc.length >> 1];
  for (const f of [...got, ...still]) f.blots = f.blots.map(([pg, x, y, m, cx, cy, j]) => [pg, x - (cx - 28 * S), y - (cy - (28 + 230 * j) * S), m]);
  // (a glyph at rest: page, x, y, mass; a frame's glyph is it if within 3 px and of a like mass)
  const ref = [];
  for (const f of still) for (const b of f.blots) if (!ref.some((r) => r[0] === b[0] && Math.hypot(r[1] - b[1], r[2] - b[2]) < 0.6 && Math.abs(r[3] - b[3]) < r[3] * 0.1)) ref.push(b);
  const match = (b) => {
    let best = null, bd = 3;
    for (const r of ref) if (r[0] === b[0] && b[3] > r[3] * 0.85 && b[3] < r[3] * 1.18) { const dd = Math.hypot(r[1] - b[1], r[2] - b[2]); if (dd < bd) { bd = dd; best = r; } }
    return best && { r: best, d: bd };
  };
  const first = new Map();
  let lost = 0, off = 0, worst = 0;
  for (let k = 0; k < got.length; k++) for (const b of got[k].blots) {
    const m = match(b);
    if (!m) { lost++; continue; }
    worst = Math.max(worst, m.d);
    if (m.d > 0.25) off++;
    if (!first.has(m.r)) first.set(m.r, { k, d: m.d, b, r: m.r });
  }
  const firstOff = [...first.values()].filter((f) => f.d > 0.25);
  t.diagnostic(`${x ? 'engine X' : 'the reader\'s own engine'}: ${frames.length} frames, ${got.reduce((a, f) => a + f.blots.length, 0)} glyphs read, ${ref.length} at rest (${still.length} shots); first shown off their place by over 0.25 device px ${firstOff.length} of ${first.size} (at most ${Math.max(0, ...[...first.values()].map((f) => f.d)).toFixed(2)}); any frame off ${off}, at most ${worst.toFixed(2)}; none at rest within 3 px ${lost}`);
  if (firstOff.length) t.diagnostic(`first off: ${firstOff.slice(0, 12).map((f) => `frame ${f.k} page ${f.b[0]} at ${f.b[1].toFixed(1)},${f.b[2].toFixed(1)} by ${(f.b[1] - f.r[1]).toFixed(2)},${(f.b[2] - f.r[2]).toFixed(2)}`).join('; ')}`);
  if (process.env.TP_DUMP) { const h = {}; for (const f of first.values()) { const k = f.d <= 0.25 ? '<=0.25' : f.d <= 0.75 ? '0.25-0.75' : f.d <= 1.25 ? '0.75-1.25' : f.d <= 2 ? '1.25-2' : '>2'; h[k] = (h[k] || 0) + 1; } t.diagnostic(`first-shown distribution: ${JSON.stringify(h)}; by mass under/over 400: ${JSON.stringify([...first.values()].reduce((a, f) => { const k = (f.b[3] < 400 ? 's' : 'l') + (f.d > 0.25 ? 'off' : 'ok'); a[k] = (a[k] || 0) + 1; return a; }, {}))}`); }
  return { firstOff: firstOff.length, seen: first.size, frames: frames.length };
}

test('scrolled, engine X\'s text is in its place from the first frame it shows: no glyph further than a quarter of a device px from where it settles', { skip: !chromePath() }, async (t) => {
  an ??= await browser.newPage();
  const own = await run(t, false);
  const x = await run(t, true);
  assert.ok(x.frames > 30 && x.seen > 200, `${x.frames} frames, ${x.seen} glyphs seen`);
  assert.equal(x.firstOff, 0, `glyphs first shown off their place (the reader's own engine: ${own.firstOff} of ${own.seen})`);
});
