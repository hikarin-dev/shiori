// reader-renditions.js — pages drawn at the size they are shown (the owner's rule, 2026-12-12: "always
// render at maximum viewable resolution based on the current size of the page on screen"; plans/reader-spec.md
// §1). A page shown smaller than its pixels is decoded at its box's size in device pixels, in workers
// (reader-rendition-worker.js), and drawn 1:1 in a canvas laid over its <img>; the <img> keeps its source,
// its box and its events, and is never decoded meanwhile (opacity 0: the browser skips it). Where no copy
// at the box's size is held, the <img> shows the original, in full: that is the fallback for every case
// (a page shown at or above its own size, a box that changed, a pinch zoom, the switch off).
//
// Why: a decoded page costs its pixel count, not its size on screen, and the page's own thread decodes some
// 50 full pages a second however many are asked; these workers decode several times that, and each copy
// costs what the screen shows. Measured on the owner's 7 MP pages (plans/reader-optimization-probes):
// a copy made at the size the browser paints the box at and drawn 1:1 differs from the browser drawing the
// original there by 54–66 dB PSNR, never more than a few levels, and is no softer; one a single device
// pixel off is visibly softer (about 41 dB, a fifth to a third of the fine detail gone): so a copy is
// shown only at exactly the size it was made for.
//
// That size is the box's in whole device pixels as the browser paints it: its edges rounded to the screen's
// pixels where they fall (a box 1121.16 device pixels wide is painted 1121 or 1122 wide, by where it
// starts), read from the box observer (device-pixel-content-box) or worked out from the box's edges. A
// copy is a bitmap of exactly that size, drawn in a canvas given the img's own box, so the browser rounds
// both alike and draws the bitmap 1:1. Copies live in memory only, at most KEEP of them and KEEP_BYTES,
// the least recently used that isn't shown let go first. A copy whose box changes (a zoom, a resize, a fit, the window moved to another screen) stays on
// screen only until the original is decoded, then the original shows until a copy at the new size is made;
// the pages on screen at rest have their originals decoded beforehand (REST_MS), so a zoom finds them there.

export const KEEP = 32;          // as many as the page modes keep decoded (reader.js DECODED_KEEP)
export const KEEP_BYTES = 256e6;
const REST_MS = 400;        // on screen this long: the original is decoded too, the fallback for a zoom
const SETTLE_MS = 150;      // a box that changed is asked for again this long after the last change
const JOB_MS = 8000;        // a copy not made by then is given up: the original shows

// Whether this browser can draw them: workers, bitmaps and a canvas that takes a bitmap whole.
// The device pixels a box from `start` to `start + length` (CSS px, in the document) is painted across at
// pixel ratio d: its edges rounded to the screen's pixels. The browser lays out in 64ths of a device pixel
// and rounds halves up; an edge is first put back on that grid (a CSS figure read back is a float a hair off
// it: 987.49998 would round the other way from the 987.5 the browser has).
export function paintedSpan(start, length, d) {
  const edge = (v) => Math.round(Math.round(v * d * 64) / 64);
  return edge(start + length) - edge(start);
}

// The line can reach an edge before the next decode finishes. Both the
// loading window and the workers must consider that last row eligible.
export function stripLead(lead, current, first, count, dir, limit) {
  const left = dir > 0 ? first + count - 1 - current : current - first;
  return Math.max(0, Math.min(left, limit, lead));
}

export function renditionsSupported() {
  try {
    return typeof Worker === 'function' && typeof createImageBitmap === 'function'
      && !!document.createElement('canvas').getContext('2d');
  } catch { return false; }
}

// `Worker`, `ResizeObserver`, `setTimeout`, `clearTimeout`: the reader's own (stopped with it).
// `ensureWrap(img)`: the img's positioned wrap. `onSettle()`: boxes changed and have stopped changing: ask
// for the pages shown again. `onChange()`: what is held changed (the debug view). `rank(url)`: which copy
// waiting to be begun goes first, asked each time a worker is free (a copy can't be stopped once begun):
// the lowest first; Infinity, not yet (it would be passed before it is made: it waits); below 0, never (its
// page was passed: let go, its waiters told null). Without it, first asked first begun.
// `room()`: how many copies may be under way at once now (all the workers take, without it).
export function createRenditions({ Worker, ResizeObserver, setTimeout, clearTimeout, ensureWrap, onSettle, onChange, rank, room }) {
  const supported = renditionsSupported();
  // Half the cores, at most 8 (step N, 2026-12-14): sized for an average computer, never more memory while moving
  // than 6 took; 12 and 16 were measured and left (the owner: use the hardware, not over the top).
  const WORKERS = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  const AT_ONCE = 2;        // asked of each worker at a time; the rest wait here, where they can be dropped
  let enabled = true, suspended = false, closed = false;
  const byUrl = new Map();        // url → { url, bw, bh, dpr, nw, nh, el, canvas, bytes, img, used }
  const jobs = new Map();         // url → the copy being made { url, bw, bh, dpr, promise, done, worker }
  const animated = new Set();    // keep the native image visible at every zoom
  const naturals = new Map();     // url → { naturalWidth, naturalHeight }
  const queue = [];
  let workers = null;
  let seq = 0, bytes = 0, useClock = 0;
  // How long a copy takes once begun (read, decoded and scaled, ms): the last few, so the reader can tell
  // which pages it would have passed by the time theirs is made.
  const took = [];
  const waiting = new Map();      // request id → job
  const decodedOriginal = new WeakMap();   // img → the src whose original was decoded
  const settling = new WeakSet();          // imgs whose copy waits for the original to be decoded
  const sizes = new WeakMap();             // img → its last box { w, h (CSS px), dw, dh (device px) }
  const restTimers = new Map();            // img → timer: the original decoded once at rest
  const abort = new AbortController();

  const dpr = () => window.devicePixelRatio || 1;
  const on = () => enabled && supported && !suspended && !closed;
  // A box: { w, h } its CSS size, { dw, dh } the device pixels it is painted at.
  const fits = (e, box) => e.bw === box.dw && e.bh === box.dh && e.dpr === dpr();
  // img's box as it is laid out now; null when it has none.
  function measure(img) {
    const r = img?.isConnected ? img.getBoundingClientRect() : null;
    if (!(r?.width > 0 && r.height > 0)) return null;
    const s = sizes.get(img);
    if (s?.dw && Math.abs(s.w - r.width) < 1e-3 && Math.abs(s.h - r.height) < 1e-3 && s.dpr === dpr()) return s;
    // (Its edges where the page paints them: in the document, which the window scrolls as a whole.)
    const d = dpr(), x = r.left + window.scrollX, y = r.top + window.scrollY;
    return { w: r.width, h: r.height, dw: paintedSpan(x, r.width, d), dh: paintedSpan(y, r.height, d) };
  }
  // The box of w × h CSS px whose top left is at x, y in the window.
  function boxAt(x, y, w, h) {
    const d = dpr(), X = x + window.scrollX, Y = y + window.scrollY;
    return { w, h, dw: paintedSpan(X, w, d), dh: paintedSpan(Y, h, d) };
  }
  // The box a page will have in img when shown there at w × h CSS px: img's own if it has that size now (the
  // same place, so the same pixels), else rounded as a box starting on a pixel would be.
  function predict(img, w, h) {
    const m = measure(img);
    if (m && Math.abs(m.w - w) < 0.01 && Math.abs(m.h - h) < 0.01) return m;
    const d = dpr();
    return { w, h, dw: Math.round(w * d), dh: Math.round(h * d) };
  }
  const touch = (e) => { e.used = ++useClock; };

  // ── Workers ──
  function startWorkers() {
    if (workers) return workers;
    workers = [];
    try {
      for (let i = 0; i < WORKERS; i++) {
        const worker = new Worker(new URL('./reader-rendition-worker.js', import.meta.url), { type: 'module' });
        worker.busy = 0;
        worker.onmessage = ({ data }) => { const job = waiting.get(data.id); if (job) { waiting.delete(data.id); worker.busy--; finish(job, data); } pump(); };
        worker.onerror = () => dropWorker(worker);
        workers.push(worker);
      }
    } catch {}
    return workers;
  }
  function dropWorker(worker) {
    workers = workers.filter((w) => w !== worker);
    try { worker.terminate(); } catch {}
    for (const [id, job] of waiting) if (job.worker === worker) { waiting.delete(id); finish(job, { error: 'worker' }); }
    pump();
  }

  // The job to begin next: the one rank puts first (those it lets go are let go here), else the oldest.
  function next() {
    let best = -1, bestRank = Infinity;
    for (let i = 0; i < queue.length; i++) {
      const job = queue[i];
      if (jobs.get(job.url) !== job) { queue.splice(i--, 1); job.done(false); continue; }   // dropped or asked again at another size
      if (!rank) return queue.shift();
      const r = rank(job.url);
      if (r < 0) { queue.splice(i--, 1); jobs.delete(job.url); job.done(null); continue; }
      if (r < bestRank) { best = i; bestRank = r; }
    }
    return best < 0 ? null : queue.splice(best, 1)[0];
  }

  function pump() {
    if (closed) return;
    const list = startWorkers();
    if (!list.length) { while (queue.length) finish(queue.shift(), { error: 'no workers' }); return; }
    while (queue.length) {
      const worker = list.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (worker.busy >= AT_ONCE || (room && waiting.size >= room())) return;
      const job = next();
      if (!job) return;
      worker.busy++;
      job.worker = worker;
      job.began = performance.now();
      const id = ++seq;
      waiting.set(id, job);
      const fail = (error) => { if (waiting.delete(id)) { worker.busy--; finish(job, { error }); pump(); } };
      setTimeout(() => fail('timeout'), JOB_MS);
      fetch(job.url).then((r) => r.blob()).then(
        (blob) => { const n = naturals.get(job.url); worker.postMessage({ id, blob, w: job.bw, h: job.bh, nw: n?.naturalWidth, nh: n?.naturalHeight }); },
        () => fail('read'));
    }
  }

  function finish(job, { nw, nh, bitmap, error, animated: moving }) {
    if (nw && nh) naturals.set(job.url, { naturalWidth: nw, naturalHeight: nh });
    if (bitmap && job.began) { took.push(performance.now() - job.began); if (took.length > 16) took.shift(); }
    const current = jobs.get(job.url) === job;
    if (current && moving) animated.add(job.url);
    if (current) jobs.delete(job.url);
    if (error || !bitmap || !current || closed || !on()) { bitmap?.close(); job.done(false); return; }
    const old = byUrl.get(job.url);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    // A canvas the page's own thread draws (willReadFrequently: not the GPU's), painted with the page as an
    // image is: one the compositor draws (a bitmap renderer's, an accelerated one) is a layer of its own, and
    // lifts the reader's bars and a translation's text over it onto layers (their words smoothed otherwise).
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0);
    bitmap.close();
    const el = document.createElement('div');
    el.className = 'page-rendition';
    el.setAttribute('aria-hidden', 'true');
    el.appendChild(canvas);
    const e = { url: job.url, bw: canvas.width, bh: canvas.height, dpr: job.dpr, nw, nh, el, canvas, bytes: canvas.width * canvas.height * 4, img: null, used: 0 };
    touch(e);
    const img = old?.img;
    if (old) drop(old);
    byUrl.set(job.url, e);
    bytes += e.bytes;
    if (img) show(img);
    trim();
    onChange?.();
    job.done(true);
  }

  // ── Copies ──
  // Whether a copy is the way to show url in a box of w × h CSS px: the switch is on and the page is larger
  // than the box both ways (or its size isn't known yet: the worker will say).
  function applies(url, w, h) {
    if (!on() || !url || !w || !h || animated.has(url)) return false;
    const n = naturals.get(url);
    const d = dpr();
    return !n || (w * d < n.naturalWidth && h * d < n.naturalHeight);
  }
  function held(url, box) {
    const e = byUrl.get(url);
    return !!e && !!box && fits(e, box);
  }
  const making = (url) => jobs.has(url);

  // A copy of url for a box (measure, predict): true once it is held, false where the original is to show.
  function make(url, box) {
    if (!box || !applies(url, box.w, box.h) || !(box.dw > 0 && box.dh > 0)) return Promise.resolve(false);
    const e = byUrl.get(url);
    if (e && fits(e, box)) { touch(e); return Promise.resolve(true); }
    const d = dpr();
    const now = jobs.get(url);
    if (now && now.bw === box.dw && now.bh === box.dh && now.dpr === d) return now.promise;
    let done;
    const job = { url, bw: box.dw, bh: box.dh, dpr: d, promise: new Promise((r) => { done = r; }), done: null, worker: null };
    job.done = done;
    jobs.set(url, job);   // (one asked at another size before it is superseded: its answer is let go)
    queue.push(job);
    pump();
    return job.promise;
  }

  // Let url's copy go (its page left the reader's reach), unless it is on screen.
  function release(url) {
    const job = jobs.get(url);
    if (job) jobs.delete(url);
    const e = byUrl.get(url);
    if (e && !e.img) drop(e);
  }

  // Every copy held that isn't on screen and `keep(url)` doesn't want let go.
  function keepOnly(keep, returnBytes = 0) {
    const outside = [];
    for (const e of byUrl.values()) {
      e.spare = !e.img && !keep(e.url);
      if (e.spare) outside.push(e);
    }
    if (returnBytes) outside.sort((a, b) => b.used - a.used);
    for (const e of outside) {
      if (e.bytes <= returnBytes) returnBytes -= e.bytes;
      else drop(e);
    }
  }

  // img's copy let go though img stays (its page went out of the reach the reader keeps decoded): the
  // original is its picture again, decoded by the browser only if it comes to be drawn.
  function letGo(img) {
    const e = img._rend;
    if (e) drop(e);
  }

  function drop(e) {
    if (byUrl.get(e.url) === e) byUrl.delete(e.url);
    bytes -= e.bytes;
    if (e.img) unattach(e.img);
    e.el.remove();
    e.canvas.width = e.canvas.height = 0;   // its pixels let go now, not when the canvas is collected
    onChange?.();
  }

  function trim() {
    if (byUrl.size <= KEEP && bytes <= KEEP_BYTES) return;
    // A page decoded ahead can be older than the spare copies behind the
    // reader. Give those up first when a new decode fills the cache.
    const loose = [...byUrl.values()].filter(e => !e.img)
      .sort((a, b) => Number(!!b.spare) - Number(!!a.spare) || a.used - b.used);
    for (const e of loose) {
      if (byUrl.size <= KEEP && bytes <= KEEP_BYTES) break;
      drop(e);
    }
  }

  // ── On screen ──
  // Show img's copy if one is held at the size its box is now; otherwise the original shows. Returns whether
  // the copy shows. `box`: the img's box when known (the box observer's), else it is measured.
  function show(img, box) {
    const url = img.getAttribute('src') || '';
    const e = on() ? byUrl.get(url) : null;
    if (e) {
      const b = box || measure(img);
      if (b && fits(e, b)) { attach(img, e, b); return true; }
    }
    if (img._rend && img._rend.url === url && on()) fallBack(img);   // the same page at another size
    else if (img._rend) unattach(img);                               // another page, or none
    return false;
  }

  // Show img's copy, making it first if it isn't held: true once it shows, false where the original shows,
  // null where it was let go before it was begun.
  async function render(img, tries = 2) {
    if (show(img) || !on()) return !!img._rend && img._rend.url === img.getAttribute('src');
    const url = img.getAttribute('src') || '';
    if (!url.startsWith('blob:')) return false;
    const box = measure(img);
    if (!box) return false;
    const ok = await make(url, box);
    if (ok === null) return null;   // let go before it was begun (its page passed): nothing else is asked for it
    if (!ok || img.getAttribute('src') !== url) return false;
    if (show(img)) return true;
    return tries > 1 ? render(img, tries - 1) : false;   // the box moved while it was made
  }

  function attach(img, e, box) {
    if (img._rend !== e || e.el.parentElement !== img.parentElement || e.el.previousElementSibling !== img) {
      if (img._rend && img._rend !== e) unattach(img);
      if (e.img && e.img !== img) unattach(e.img);
      ensureWrap(img);
      img.after(e.el);
      e.img = img;
      img._rend = e;
    }
    settling.delete(img);
    e.canvas.classList.remove('settling');
    // The img's own box: the browser rounds it to the screen's pixels as it does the img's, to the bitmap's size.
    const cw = `${box.w}px`, ch = `${box.h}px`;
    if (e.canvas.style.width !== cw) e.canvas.style.width = cw;
    if (e.canvas.style.height !== ch) e.canvas.style.height = ch;
    if (!img.classList.contains('page-rendered')) img.classList.add('page-rendered');
    watch(img);
    // Observed anew for each page shown in it (unattach stops it): the observer reports it at once.
    if (!observed.has(img)) { observed.add(img); rested.observe(img); }
    touch(e);
  }

  function unattach(img) {
    const e = img._rend;
    if (!e) return;
    e.el.remove();
    e.img = null;
    img._rend = null;
    settling.delete(img);
    e.canvas.classList.remove('settling');
    img.classList.remove('page-rendered');
    clearTimeout(restTimers.get(img));
    restTimers.delete(img);
    rested.unobserve(img);
    observed.delete(img);
  }

  // The page shown at another size: its copy stays (drawn smoothly to the new size) only until the original
  // is decoded, then the original shows, in full, until a copy at the new size is made (onSettle).
  function fallBack(img) {
    const src = img.getAttribute('src');
    if (decodedOriginal.get(img) === src) { unattach(img); return; }
    if (settling.has(img)) return;
    settling.add(img);
    const e = img._rend;
    e.canvas.classList.add('settling');
    img.decode().catch(() => {}).then(() => {
      if (img.getAttribute('src') === src) decodedOriginal.set(img, src);
      if (!settling.has(img) || img._rend !== e) return;
      settling.delete(img);
      e.canvas.classList.remove('settling');
      show(img);
    });
  }

  // Boxes that change. Every img showing a page is watched: a copy that no longer fits falls back at once,
  // and once they have stopped changing for SETTLE_MS the reader asks for the pages shown again.
  let settleTimer = 0;
  const boxes = new ResizeObserver((entries) => {
    let changed = false;
    const d = dpr();
    for (const entry of entries) {
      const img = entry.target, r = entry.contentRect;
      // (Under device emulation the browser tells CSS pixels here: a size that isn't the box's at this pixel
      // ratio is not taken.)
      let px = entry.devicePixelContentBoxSize?.[0];
      if (px && (Math.abs(px.inlineSize - r.width * d) > 1 || Math.abs(px.blockSize - r.height * d) > 1)) px = null;
      const was = sizes.get(img);
      // (A browser that doesn't tell device pixels: its CSS size alone, the device pixels worked out by measure.)
      const now = { w: r.width, h: r.height, dw: px?.inlineSize, dh: px?.blockSize, dpr: d };
      sizes.set(img, now);
      if (!was || (was.dw === now.dw && was.dh === now.dh && Math.abs(was.w - now.w) < 1e-3 && Math.abs(was.h - now.h) < 1e-3)) continue;
      changed = true;
      if (img._rend) show(img, now.dw ? now : undefined);
    }
    if (changed) settleSoon();
  });
  function settleSoon() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { if (on()) onSettle?.(); }, SETTLE_MS);
  }
  const watched = new WeakSet();
  function watch(img) {
    if (watched.has(img)) return;
    watched.add(img);
    try { boxes.observe(img, { box: 'device-pixel-content-box' }); } catch { boxes.observe(img); }
  }
  function unwatch(img) { if (watched.has(img)) { watched.delete(img); boxes.unobserve(img); sizes.delete(img); } }

  // At rest on screen, a page's original is decoded too: a zoom then shows it at once, not a stretched copy.
  const observed = new WeakSet();
  const rested = new IntersectionObserver((entries) => {
    for (const { target: img, isIntersecting } of entries) {
      if (isIntersecting) restSoon(img);
      else { clearTimeout(restTimers.get(img)); restTimers.delete(img); }
    }
  });
  function restSoon(img) {
    clearTimeout(restTimers.get(img));
    restTimers.set(img, setTimeout(() => {
      restTimers.delete(img);
      const src = img.getAttribute('src');
      if (!img._rend || decodedOriginal.get(img) === src) return;
      img.decode().then(() => { if (img.getAttribute('src') === src) decodedOriginal.set(img, src); }, () => {});
    }, REST_MS));
  }

  // Every copy shown checked against its box again (the pixel ratio changed: the window moved to another
  // screen, or the browser's zoom).
  function revalidate() {
    for (const e of byUrl.values()) if (e.img) show(e.img);
    settleSoon();
  }

  // A pinch zoom magnifies the page past its copy: the originals show while it is magnified.
  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => {
    const pinched = vv.scale > 1.001;
    if (pinched === suspended) return;
    suspended = pinched;
    if (pinched) { for (const e of byUrl.values()) if (e.img) unattach(e.img); }
    else settleSoon();
  }, { signal: abort.signal });
  let ratioQuery = null;
  function watchRatio() {
    ratioQuery?.removeEventListener('change', onRatio);
    ratioQuery = window.matchMedia(`(resolution: ${dpr()}dppx)`);
    ratioQuery.addEventListener('change', onRatio, { signal: abort.signal });
  }
  function onRatio() { watchRatio(); revalidate(); }
  watchRatio();

  function dropAll() {
    for (const job of jobs.values()) job.done(false);
    jobs.clear();
    queue.length = 0;
    for (const e of [...byUrl.values()]) drop(e);
  }

  return {
    supported,
    on,
    pump,
    // How long a copy takes once begun (ms; 0 before the first): of the last 16, one in five took longer.
    serviceMs: () => (took.length ? [...took].sort((a, b) => a - b)[Math.floor(took.length * 0.8)] : 0),
    // How many are made at once.
    atOnce: () => (workers?.length || WORKERS) * AT_ONCE,
    applies, held, making, make, release, keepOnly, letGo, show, render, watch, unwatch, unattach, revalidate, measure, predict, boxAt,
    natural: (url) => naturals.get(url) || null,
    noteNatural(url, nw, nh) { if (url && nw > 0 && nh > 0 && !naturals.has(url)) naturals.set(url, { naturalWidth: nw, naturalHeight: nh }); },
    holds: (url) => byUrl.has(url),
    // url is revoked: nothing of it is kept.
    forget(url) { release(url); naturals.delete(url); animated.delete(url); },
    heldBytes: () => bytes,
    setEnabled(next) {
      enabled = !!next;
      if (!enabled) dropAll();
    },
    close() {
      dropAll();
      closed = true;
      clearTimeout(settleTimer);
      boxes.disconnect();
      rested.disconnect();
      abort.abort();
      for (const w of workers || []) { try { w.terminate(); } catch {} }
      workers = [];
    },
  };
}
