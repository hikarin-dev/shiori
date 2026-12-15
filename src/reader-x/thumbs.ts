// reader-x/thumbs.ts — engine X's thumbnail strip, as the current engine's (reader spec §7–10; reader.js's
// thumbnail code, the same frame elements and reader.css): G, its buttons and the bar's drag-out open it; the
// thumbs near its view are in the page, each placed by its index; a lazy follow (pushing, centring, snapping);
// a click goes to its page; a drag swipes it, Shift + drag scrubs; the wheel over it pans it; its top edge
// resizes it. Thumbnails are the pages' stored ones while those are wide enough (page-thumb-store.js, shared with
// the overview), made in memory in a worker otherwise (thumb-worker.js), kept in a memory LRU, and made for the
// whole scope in the background while reading (the warm-up), pausing while the reader is busy.
import * as platform from '@lib/platform.js';
import { STORED_THUMB_W, storedThumb, thumbFits } from '@lib/page-thumb-store.js';
import { resizeToWidth } from '@lib/image-util.js';

export type ThumbHost = {
  signal: AbortSignal;
  scope(): { base: number; count: number };   // the pages the strip covers (global indices)
  key(gi: number): string | undefined;        // a stored page's key (its url); none while it is still to come
  ref(gi: number): { gid: string; n: number };
  read(gi: number): Promise<Blob | null>;
  strip(): boolean;                           // the strip view (else single or double page)
  cur(): number;                              // the page being read (global)
  prop(): number;                             // strip: the reading line as a proportion of the scope (0 at the
  endP(): number;                             //   first page's top, 1 at the last's; up to endP() at the end)
  scrubTo(p: number): void;                   // the reader to proportion p (strip: eased; page modes: its page)
  aim(p: number): void;                       // strip: where a scrub points, which the counter shows at once
  rest(gi: number): void;                     // the pointer rests on a thumb: its page is readied
  pick(gi: number): void;                     // a thumb clicked
  picking(): boolean;                         // the pages still gliding to a clicked thumb
  busy(): boolean;                            // turning pages in quick succession, or flying: no thumbnails made
  opened(open: boolean): void;
};

const THUMB_GEN_MAX = 4, THUMB_CACHE_MAX = 4000, THUMB_CACHE_BYTES = 64 * 1024 * 1024;
const THUMB_SCALE = 1.5, THUMB_STEP = 32, THUMB_MAX_W = 768;
const THUMB_FORMAT = { format: 'image/webp', quality: 0.82 };
const THUMB_WARM_MAX = 4000, WARM_JOBS = 2, THUMB_REACH = 1;
const SCRUB_EASE_MS = 30, SCRUB_GAP_MIN = 1000 / 240, SCRUB_GAP_MAX = 100;

type Entry = { url: string; width: number; bytes: number };
export type BarPress = { out: boolean; opened: boolean; revealed: boolean; pos: number | null; clientX: number | null; anchor: [number, number] | null };

// Piecewise-linear map of x through ascending control points, clamped to the ends (reader.js _mapThrough).
export function mapThrough(x: number, points: number[][]) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    if (x <= x1) return x1 - x0 < 1e-6 ? y1 : y0 + (x - x0) * (y1 - y0) / (x1 - x0);
  }
  return points[points.length - 1][1];
}
// The path bent through `anchor`, the place a scrub picks up from after the page moved under it (_anchoredPath).
export function anchoredPath(points: number[][], anchor: number[] | null) {
  if (!anchor) return points;
  const [ax, ay] = anchor;
  const first = points[0], last = points[points.length - 1];
  const mid = points.slice(1, -1).filter(([x, y]) => (x < ax && y < ay) || (x > ax && y > ay));
  return [first, ...mid, [Math.max(first[0], Math.min(last[0], ax)), Math.max(first[1], Math.min(last[1], ay))], last].sort((p, q) => p[0] - q[0]);
}

export function thumbStrip(host: ThumbHost) {
  const { signal } = host;
  const $ = (id: string) => document.getElementById(id) as HTMLElement;
  const strip = $('thumbStrip'), handle = $('thumbResizeHandle'), thumbBtn = $('thumbBtn'), html = document.documentElement;
  let stopped = false;
  signal.addEventListener('abort', () => {
    stopped = true;
    cancelAnimationFrame(swipeRaf); cancelAnimationFrame(wheelRaf); cancelAnimationFrame(scrubRaf); clearTimeout(warmTimer); clearTimeout(genDeferred); clearTimeout(openTimer);
    for (const w of workers || []) w.terminate();
    for (const e of cache.values()) URL.revokeObjectURL(e.url);
    cache.clear();
    strip.replaceChildren(); strip.classList.remove('open', 'dragging', 'scrubbing'); strip.style.height = '';
    handle.classList.remove('show', 'active'); thumbBtn.classList.remove('active');
    document.body.classList.remove('thumbs-open', 'thumb-dragging', 'thumb-resizing', 'thumb-revealing');
    html.style.removeProperty('--thumb-shown');
  });

  let open = false, height = 88;
  let track: HTMLElement | null = null, indicator: HTMLElement | null = null;
  const els = new Map<number, HTMLElement>();   // local index → its .thumb-item, those in the page
  let base = 0, n = 0, active = -1;
  const built = () => (track ? n : 0);

  // ── Making and keeping them ──
  const cache = new Map<string, Entry>();   // page key → its copy (Map order = LRU order)
  let cacheBytes = 0;
  const queue: { gi: number; key: string; resolve: (url: string) => void }[] = [];
  const inFlight = new Map<string, Promise<string>>();
  let genActive = 0;
  const itemW = () => (height - 7) * 52 / 74;   // reader.css .thumb-item's width
  // the width a copy needs: the thumbs' device pixels × THUMB_SCALE, stepped, or the stored one's while it fits
  function thumbWidth() {
    const w = itemW() * (window.visualViewport?.scale || 1);
    if (thumbFits(w)) return STORED_THUMB_W;
    return Math.min(THUMB_MAX_W, Math.ceil(w * THUMB_SCALE / THUMB_STEP) * THUMB_STEP);
  }
  const imgOf = (key: string) => {
    for (const el of els.values()) { const img = el.firstElementChild as HTMLImageElement; if (host.key(Number(img.dataset.idx)) === key) return img; }
    return null;
  };
  function cached(key: string) {
    const e = cache.get(key);
    if (e) { cache.delete(key); cache.set(key, e); }
    return e;
  }
  function keep(key: string, entry: Entry) {
    const old = cache.get(key);
    if (old) { cache.delete(key); cacheBytes -= old.bytes; }
    cache.set(key, entry); cacheBytes += entry.bytes;
    if (old) { const img = imgOf(key); if (img && img.getAttribute('src') === old.url) img.src = entry.url; URL.revokeObjectURL(old.url); }
    while (cache.size > THUMB_CACHE_MAX || cacheBytes > THUMB_CACHE_BYTES) {
      const [k, e] = cache.entries().next().value as [string, Entry];
      cache.delete(k); cacheBytes -= e.bytes;
      const img = imgOf(k);
      if (img && img.getAttribute('src') === e.url) { img.removeAttribute('src'); delete img.dataset.queued; }
      URL.revokeObjectURL(e.url);
    }
  }
  function make(gi: number): Promise<string> {
    const key = host.key(gi);
    if (!key) return Promise.resolve('');
    let job = inFlight.get(key);
    if (!job) {
      job = new Promise((resolve) => { queue.push({ gi, key, resolve }); pump(); });
      inFlight.set(key, job);
      job.then(() => inFlight.delete(key));
    }
    return job;
  }
  let genDeferred = 0;
  async function pump() {
    if (stopped || genActive >= THUMB_GEN_MAX || !queue.length) return;
    if (host.busy()) {   // a page turned or the strip flying: making one reads and resizes a whole page
      if (!genDeferred) genDeferred = window.setTimeout(() => { genDeferred = 0; for (let i = 0; i < THUMB_GEN_MAX; i++) pump(); }, 250);
      return;
    }
    genActive++;
    const { gi, key, resolve } = queue.shift()!;
    try {
      const width = thumbWidth(), have = cached(key);
      if (have && have.width >= width) { resolve(have.url); return; }
      const { gid, n: num } = host.ref(gi);
      const small = width === STORED_THUMB_W
        ? await storedThumb(gid, num, key, { original: () => host.read(gi), resize })
        : await host.read(gi).then((b) => (b ? resize(b, width) : null));
      if (stopped) return;
      if (!small) { resolve(have?.url || ''); return; }
      const entry = { url: URL.createObjectURL(small), width, bytes: small.size };
      keep(key, entry);
      resolve(entry.url);
    } catch { resolve(''); } finally {
      genActive--;
      if (!stopped) pump();
    }
  }
  // workers on first use; one that fails hands its requests to this thread (reader.js _thumbWorker)
  const WORKERS = Math.max(1, Math.min(2, Math.floor((navigator.hardwareConcurrency || 4) / 4)));
  let workers: Worker[] | null = null, turnAt = 0, seq = 0;
  const pending = new Map<number, { resolve: (b: Blob | null) => void; worker: Worker; blob: Blob; width: number }>();
  function worker() {
    if (!workers) {
      workers = [];
      try {
        for (let i = 0; i < WORKERS; i++) {
          const w = new Worker(new URL('../../app/js/thumb-worker.js', import.meta.url), { type: 'module' });
          w.onmessage = ({ data }) => { const job = pending.get(data.id); if (job) { pending.delete(data.id); job.resolve(data.blob || null); } };
          w.onerror = () => drop(w);
          workers.push(w);
        }
      } catch {}
    }
    return workers.length ? workers[turnAt++ % workers.length] : null;
  }
  function drop(w: Worker) {
    workers = (workers || []).filter((x) => x !== w);
    try { w.terminate(); } catch {}
    for (const [id, job] of pending) if (job.worker === w) { pending.delete(id); job.resolve(resizeToWidth(job.blob, job.width, THUMB_FORMAT).catch(() => null) as any); }
  }
  function resize(blob: Blob, width: number): Promise<Blob | null> {
    const w = worker();
    if (!w) return resizeToWidth(blob, width, THUMB_FORMAT).catch(() => null);
    return new Promise((resolve) => { const id = ++seq; pending.set(id, { resolve, worker: w, blob, width }); w.postMessage({ id, blob, width, ...THUMB_FORMAT }); });
  }

  // The warm-up: every page of the scope, nearest the reading position first, WARM_JOBS at a time (§10).
  let warmTimer = 0, warming = 0;
  const warmPicked = new Set<string>(), warmFailed = new Set<string>();
  function warm(delay = 300) {
    if (stopped || warmTimer || warming >= WARM_JOBS) return;
    warmTimer = window.setTimeout(() => { warmTimer = 0; (window.requestIdleCallback || ((f: () => void) => f()))(warmNext, { timeout: 500 }); }, delay);
  }
  function warmNext() {
    if (stopped) return;
    if (host.busy()) { warm(300); return; }
    while (warming < WARM_JOBS) {
      const gi = nextToWarm();
      if (gi < 0) return;
      const key = host.key(gi)!;
      warming++; warmPicked.add(key);
      make(gi).then((url) => { if (!url) warmFailed.add(key); }).finally(() => { warming--; warmPicked.delete(key); warm(0); });
    }
  }
  function nextToWarm() {
    const s = host.scope();
    if (!s.count || cache.size >= THUMB_CACHE_MAX || cacheBytes >= THUMB_CACHE_BYTES * 0.9) return -1;
    const width = thumbWidth(), centre = Math.max(s.base, Math.min(s.base + s.count - 1, host.cur()));
    for (let d = 0, seen = 0, limit = Math.min(s.count, THUMB_WARM_MAX); seen < limit; d++) {
      for (const gi of d ? [centre - d, centre + d] : [centre]) {
        if (gi < s.base || gi >= s.base + s.count) continue;
        seen++;
        const key = host.key(gi);
        if (!key || warmPicked.has(key) || warmFailed.has(key)) continue;
        const e = cache.get(key);
        if (!e || e.width < width) return gi;
      }
    }
    return -1;
  }
  // the thumbnails a scrub dragged out of the bar at gi shows first, a strip's width each side, nearest first
  function warmAround(gi: number) {
    const s = host.scope(), width = thumbWidth();
    const reach = Math.ceil((strip.clientWidth || innerWidth) / geom().pitch);
    const want = new Set<string>();
    for (let g = Math.max(s.base, gi - reach); g <= Math.min(s.base + s.count - 1, gi + reach); g++) {
      const key = host.key(g);
      if (!key || warmFailed.has(key)) continue;
      const e = cache.get(key);
      if (e && e.width >= width) continue;
      want.add(key); make(g);
    }
    if (!want.size) return;
    const first = queue.filter((e) => want.has(e.key)).sort((a, b) => Math.abs(a.gi - gi) - Math.abs(b.gi - gi));
    const rest = queue.filter((e) => !want.has(e.key));
    queue.length = 0; queue.push(...first, ...rest);
  }

  // ── The thumbs in the page (§10): each placed by its index, only those near the view ──
  let geo: { a: number; w: number; pitch: number } | null = null;
  let lo = 0, hi = -1, stripW = 0;
  function geom() {
    if (!geo) { const cs = getComputedStyle(strip), w = itemW(); geo = { a: parseFloat(cs.paddingLeft) || 0, w, pitch: w + (parseFloat(cs.columnGap) || 0) }; }
    return geo;
  }
  const leftOf = (i: number) => { const g = geom(); return g.a + i * g.pitch; };
  function within(from: number, to: number): [number, number] {
    const count = built();
    if (!count) return [0, -1];
    const { a, w, pitch } = geom();
    return [Math.max(0, Math.ceil((from - w - a) / pitch)), Math.min(count - 1, Math.floor((to - a) / pitch))];
  }
  function layoutTrack() {
    geo = null;
    if (!track) return;
    const { pitch, w } = geom();
    track.style.width = `${n ? (n - 1) * pitch + w : 0}px`;
    for (const [i, el] of els) el.style.left = `${i * pitch}px`;
  }
  function makeThumb(i: number) {
    const gi = base + i;
    const div = document.createElement('div');
    div.className = i === active ? 'thumb-item active' : 'thumb-item';
    div.dataset.idx = String(gi);
    div.style.left = `${i * geom().pitch}px`;
    const img = document.createElement('img');
    img.dataset.idx = String(gi);
    img.addEventListener('error', () => { img.removeAttribute('src'); delete img.dataset.queued; });
    div.appendChild(img);
    const num = document.createElement('span');
    num.className = 'thumb-num';
    num.textContent = String(i + 1);
    div.appendChild(num);
    return div;
  }
  function place(force = false, want = -1): HTMLElement | null {
    if (!track) return null;
    const view = stripW || strip.clientWidth || innerWidth, left = strip.scrollLeft;
    if (!force) {
      const [a, b] = within(left - view * THUMB_REACH / 2, left + view + view * THUMB_REACH / 2);
      if (a >= lo && b <= hi) return null;
    }
    [lo, hi] = within(left - view * THUMB_REACH, left + view + view * THUMB_REACH);
    const keepIt = (i: number) => (i >= lo && i <= hi) || i === active || i === want;
    for (const [i, el] of els) if (!keepIt(i) || i >= n) { el.remove(); els.delete(i); }
    const wanted: number[] = [];
    for (let i = lo; i <= hi; i++) wanted.push(i);
    for (const i of [active, want]) if (i >= 0 && i < n && (i < lo || i > hi) && !wanted.includes(i)) wanted.push(i);
    wanted.sort((x, y) => x - y);
    let next = track.firstElementChild as HTMLElement | null;
    const made: HTMLElement[] = [];
    for (const i of wanted) {
      while (next && Number(next.dataset.idx) - base < i) next = next.nextElementSibling as HTMLElement | null;
      if (next && Number(next.dataset.idx) - base === i) { next = next.nextElementSibling as HTMLElement | null; continue; }
      const el = makeThumb(i);
      track.insertBefore(el, next);
      els.set(i, el); made.push(el);
    }
    if (open) for (const el of made) enqueue(el.firstElementChild as HTMLImageElement);
    return want >= 0 ? els.get(want) || null : null;
  }
  function scrollTo(x: number) { strip.scrollLeft = x; place(); }
  const sized = new ResizeObserver(() => { stripW = strip.clientWidth; place(true); });
  sized.observe(strip);
  signal.addEventListener('abort', () => { stripW = 0; sized.disconnect(); });   // (else each visit's stayed, with its thumbnails)

  function enqueue(img: HTMLImageElement) {
    const gi = Number(img.dataset.idx), key = host.key(gi);
    if (!key) return;
    const have = cached(key);
    if (have && !img.getAttribute('src')) img.src = have.url;
    if (img.dataset.queued || (have && have.width >= thumbWidth())) return;
    img.dataset.queued = '1';
    make(gi).then((url) => { if (!stopped && url && img.isConnected && img.dataset.queued && img.getAttribute('src') !== url) img.src = url; });
  }
  const enqueueAll = () => { for (const el of els.values()) enqueue(el.firstElementChild as HTMLImageElement); };
  function enqueueNear() {
    if (!open) return;
    const [a, b] = within(strip.scrollLeft - strip.clientWidth, strip.scrollLeft + 2 * strip.clientWidth);
    for (let i = a; i <= b; i++) { const img = els.get(i)?.firstElementChild as HTMLImageElement | undefined; if (img) enqueue(img); }
  }
  function prioritize() {
    const [a, b] = within(strip.scrollLeft, strip.scrollLeft + strip.clientWidth);
    const keys = new Set<string>();
    for (let i = a; i <= b; i++) { const img = els.get(i)?.firstElementChild as HTMLImageElement | undefined; if (img && !img.getAttribute('src')) { const k = host.key(Number(img.dataset.idx)); if (k) keys.add(k); } }
    if (!keys.size) return;
    const first = queue.filter((e) => keys.has(e.key)), rest = queue.filter((e) => !keys.has(e.key));
    queue.length = 0; queue.push(...first, ...rest);
  }
  function refreshSizes() {
    for (const el of els.values()) delete (el.firstElementChild as HTMLElement).dataset.queued;
    if (open) { enqueueAll(); prioritize(); }
    warm();
  }

  function highlight(gi: number) {
    const local = gi - base;
    if (local === active) return;
    if (active >= 0) els.get(active)?.classList.remove('active');
    active = local >= 0 && local < built() ? local : -1;
    if (active >= 0) (els.get(active) || place(true, active))?.classList.add('active');
  }

  // ── Lazy follow (§9) ──
  let follow = false, followX: number | null = null;
  const stopFollow = () => { follow = false; followX = null; };
  function followReader(x: number) {
    const w = strip.clientWidth, left = strip.scrollLeft, centre = left + w / 2;
    const picking = host.picking();
    const was = followX === null ? 0 : followX - centre, now = x - centre;
    const reached = !picking && Math.abs(was) >= 0.5 && (Math.abs(now) < 0.5 || Math.sign(now) !== Math.sign(was));
    const stepped = followX !== null && Math.abs(x - followX) <= w / 2;
    followX = picking ? null : x;
    if (reached) follow = true;
    let to: number | null = null;
    if (active >= 0 && !follow) {
      const { w: tw, pitch } = geom();
      const aL = leftOf(active), aR = aL + tw, half = tw / 2, lead = half + pitch - tw;
      if ((aR <= left || aL >= left + w) && !stepped) follow = true;
      else if (x + half + lead > left + w) to = x + half + lead - w;
      else if (x - half - lead < left) to = x - half - lead;
    }
    if (follow) to = x - w / 2;
    if (to === null) return;
    to = Math.max(0, Math.min(strip.scrollWidth - w, to));
    if (Math.abs(to - left) < 0.5) return;
    cancelAnimationFrame(swipeRaf); cancelAnimationFrame(wheelRaf); wheelRaf = 0; wheelTarget = null;
    scrollTo(to);
  }
  function centreOnReader() {
    if (!open || dragging) return;
    follow = true; followX = null;
    if (host.strip()) { setIndicator(host.prop()); return; }
    if (active >= 0) followReader(leftOf(active) + geom().w / 2);
  }

  // ── The indicator (strip: the top of the screen, a thumb wide) and proportions ──
  function anchors() {
    const rect = strip.getBoundingClientRect();
    const z = rect.width / (strip.offsetWidth || rect.width);
    const count = built();
    const iW = (count ? geom().w : indicator?.offsetWidth ?? 0) * z;
    const a = count > 1 ? leftOf(0) : 0;
    const b = count > 0 ? leftOf(count - 1) : Math.max(0, strip.scrollWidth - strip.offsetWidth);
    return { z, iW, a, b };
  }
  const contentLeftOf = (p: number, a: number, b: number) => a + p * (b - a);
  function placeIndicator(contentLeft: number) {
    if (!indicator) return;
    indicator.style.left = `${contentLeft}px`;
    const count = built(), full = count ? geom().w : 0;
    const roomLeft = count ? leftOf(count - 1) + full - contentLeft : full;
    indicator.style.width = full && roomLeft < full ? `${Math.max(0, roomLeft)}px` : '';
  }
  function setIndicator(p: number) {
    const { z, iW, a, b } = anchors();
    const cl = contentLeftOf(p, a, b);
    placeIndicator(cl);
    followReader(cl + iW / (2 * z));
  }

  // ── Scrubbing (§7, §8): the reader to a proportion; in the strip it runs between the pointer's samples ──
  let dragging = false;           // a scrub under way: the reader's moves don't move the strip
  let grabOffset: number | null = null, cursorX: number | null = null, anchor: number[] | null = null;
  let scrubRaf = 0, scrubAt = 0, sampleAt = 0, gap = SCRUB_GAP_MAX;
  let fromP = 0, toP: number | null = null, runAt = 0, runMs = SCRUB_GAP_MAX;
  let scrubShown = -1;   // the proportion the scrub last put the reader at
  const runP = (now: number) => fromP + ((toP ?? fromP) - fromP) * Math.max(0, Math.min(1, (now - runAt) / runMs));
  function scrubReaderTo(p: number) {
    if (!host.strip()) { host.scrubTo(p); return; }
    host.aim(p);
    const now = performance.now(), g = now - sampleAt;
    sampleAt = now;
    const paced = Math.max(SCRUB_GAP_MIN, Math.min(SCRUB_GAP_MAX, g));
    gap = g > SCRUB_GAP_MAX ? paced : (gap + paced) / 2;
    fromP = toP === null ? host.prop() : runP(now);
    toP = p; runAt = now; runMs = gap;
    if (scrubRaf) return;
    scrubAt = now;
    scrubRaf = requestAnimationFrame(scrubFrame);
  }
  function scrubFrame(now: number) {
    scrubRaf = 0;
    if (toP === null || !host.strip() || stopped) { toP = null; return; }
    const ran = now - runAt >= runMs;
    const target = toP, run = ran ? target : runP(now);
    const at = scrubShown < 0 ? host.prop() : scrubShown;
    const p = run - (run - at) * Math.exp(-Math.max(0, now - scrubAt) / SCRUB_EASE_MS);
    scrubAt = now;
    const done = ran && Math.abs(target - p) < 1e-4;
    scrubShown = done ? target : p;
    host.scrubTo(scrubShown);
    if (done) { toP = null; scrubShown = -1; } else scrubRaf = requestAnimationFrame(scrubFrame);
  }
  function stopScrubEase() { cancelAnimationFrame(scrubRaf); scrubRaf = 0; toP = null; scrubShown = -1; }

  function dragToCursor(clientX: number) {
    const { z, iW, a, b } = anchors();
    const rect = strip.getBoundingClientRect();
    if (grabOffset === null) grabOffset = iW / 2;
    cursorX = clientX;
    const pEnd = host.strip() ? host.endP() : 1;
    let p: number, cl: number;
    if (strip.scrollWidth > strip.offsetWidth + 1) {
      const maxX = Math.max(0, strip.scrollWidth - strip.offsetWidth);
      const lo = a * z, hiV = Math.max(lo + 1, (b - maxX) * z);
      const reach = Math.max(hiV, rect.width - 1 - grabOffset);
      const vEnd = hiV + Math.min((pEnd - 1) * (b - a) * z, reach - hiV);
      const visualLeft = Math.max(lo, Math.min(vEnd, clientX - rect.left - grabOffset));
      p = mapThrough(visualLeft, anchoredPath(vEnd > hiV ? [[lo, 0], [hiV, 1], [vEnd, pEnd]] : [[lo, 0], [hiV, 1]], anchor));
      cl = contentLeftOf(p, a, b);
      scrollTo(Math.max(0, Math.min(maxX, cl - visualLeft / z)));
    } else {
      const end = b + (pEnd - 1) * (b - a);
      const left = Math.max(a, Math.min(end, (clientX - rect.left - grabOffset) / z));
      p = b > a ? mapThrough(left, anchoredPath([[a, 0], [end, pEnd]], anchor && [anchor[0] / z, anchor[1]])) : 0;
      cl = contentLeftOf(p, a, b);
    }
    placeIndicator(cl);
    scrubReaderTo(p);
  }
  // From outside the strip (the bar): the indicator to thumb position t (local, fractional), under clientX while
  // the strip can pan, centred without one; the reader follows it.
  function scrubThumbsTo(t: number, clientX: number | null, moveReader = true) {
    if (!n || !built()) return;
    const pEnd = host.strip() ? host.endP() : 1;
    const p = n > 1 ? Math.max(0, Math.min(pEnd, t / (n - 1))) : 0;
    const { z, iW, a, b } = anchors();
    const rect = strip.getBoundingClientRect();
    const cl = contentLeftOf(p, a, b);
    placeIndicator(cl);
    const maxX = Math.max(0, strip.scrollWidth - strip.offsetWidth);
    const lo = a * z, hiV = Math.max(lo, (b - maxX) * z) + (pEnd - 1) * (b - a) * z;
    const visualLeft = Math.max(lo, Math.min(hiV, (clientX ?? rect.left + rect.width / 2) - rect.left - iW / 2));
    scrollTo(Math.max(0, Math.min(maxX, cl - visualLeft / z)));
    if (moveReader) scrubReaderTo(p);
  }
  // the page moved under a scrub (the wheel): the scrub picks up from there
  let barPress: BarPress | null = null;
  function followScroll() {
    stopScrubEase();
    const p = host.prop();
    host.aim(p);
    if (!built()) return;
    if (barPress?.out) {
      const t = p * (n - 1);
      if (barPress.pos != null) barPress.anchor = [barPress.pos, t];
      scrubThumbsTo(t, barPress.clientX, false);
      return;
    }
    const { z, a, b } = anchors();
    const rect = strip.getBoundingClientRect();
    const cl = contentLeftOf(p, a, b);
    const visualLeft = (cursorX ?? rect.left + rect.width / 2) - rect.left - (grabOffset ?? 0);
    anchor = [visualLeft, p];
    const maxX = Math.max(0, strip.scrollWidth - strip.offsetWidth);
    scrollTo(Math.max(0, Math.min(maxX, cl - visualLeft / z)));
    placeIndicator(cl);
  }

  // ── Building and opening ──
  function build() {
    const s = host.scope();
    base = s.base; n = s.count;
    strip.replaceChildren(); els.clear(); active = -1;
    indicator = document.createElement('div');
    indicator.id = 'thumbViewport';
    strip.appendChild(indicator);
    indicator.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); interact(e); });
    track = document.createElement('div');
    track.className = 'thumb-track';
    strip.appendChild(track);
    layoutTrack();
    highlight(Math.min(s.base + s.count, Math.max(s.base + 1, host.cur() + 1)) - 1);
    place(true);
  }
  // the scope changed (a mode, a chapter): built again where open
  function syncScope() {
    const s = host.scope();
    const changed = s.base !== base || s.count !== n;
    if (!changed && (!open || track)) return false;
    base = s.base; n = s.count;
    if (!open) {
      if (changed && track) { strip.replaceChildren(); track = null; els.clear(); indicator = null; active = -1; }
      return false;
    }
    build(); enqueueAll(); prioritize();
    if (host.strip()) centreOnReader(); else later(centreOnReader, 100);
    return true;
  }
  let openTimer = 0;
  const later = (fn: () => void, ms: number) => { clearTimeout(openTimer); openTimer = window.setTimeout(() => { if (!stopped) fn(); }, ms); };
  function setOpen(on: boolean, persist = true) {
    open = on;
    strip.classList.toggle('open', on);
    thumbBtn.classList.toggle('active', on);
    handle.classList.toggle('show', on);
    document.body.classList.toggle('thumbs-open', on);
    host.opened(on);
    if (persist) platform.kv.set({ readerThumbsOpen: on });
    if (on) {
      if (!syncScope()) { enqueueAll(); prioritize(); }
      later(centreOnReader, host.strip() ? 50 : 250);
    }
  }
  function applyHeight(h: number) {
    const dpr = devicePixelRatio || 1;
    height = Math.max(Math.round(innerHeight * 0.15 * dpr), Math.min(Math.round(innerHeight * 0.5 * dpr), Math.round(h)));
    let fraction: number | null = null;
    if (open && strip.scrollWidth > 0) fraction = (strip.scrollLeft + strip.clientWidth / 2) / strip.scrollWidth;
    html.style.setProperty('--thumb-h', `${height}px`);
    layoutTrack();
    if (fraction !== null) {
      const maxX = Math.max(0, strip.scrollWidth - strip.clientWidth);
      strip.scrollLeft = Math.max(0, Math.min(maxX, fraction * strip.scrollWidth - strip.clientWidth / 2));
      followX = null;
    }
    place(true);
  }

  // ── Input on the strip ──
  let swipeRaf = 0, wheelRaf = 0, wheelTarget: number | null = null;
  function coast(v: number) {
    cancelAnimationFrame(swipeRaf);
    const step = () => {
      if (Math.abs(v) < 0.3) return;
      scrollTo(Math.max(0, Math.min(Math.max(0, strip.scrollWidth - strip.offsetWidth), strip.scrollLeft + v)));
      v *= 0.984;
      swipeRaf = requestAnimationFrame(step);
    };
    swipeRaf = requestAnimationFrame(step);
  }
  function click(clientX: number) {
    const { z } = anchors();
    const rect = strip.getBoundingClientRect();
    const x = (clientX - rect.left) / z + strip.scrollLeft;
    const count = built();
    if (!count) return;
    const { a, w, pitch } = geom();
    const idx = Math.max(0, Math.min(count - 1, Math.floor((x - a - w) / pitch) + 1));
    stopFollow();
    if (host.strip() || base + idx !== host.cur()) host.pick(base + idx);
  }
  function interact(first: PointerEvent) {
    const id = first.pointerId, startX = first.clientX, scrub = first.shiftKey;
    let moved = false, lastX = startX, lastT = performance.now(), v = 0;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!moved) {
        if (Math.abs(ev.clientX - startX) < 4) return;
        moved = true;
        stopFollow(); cancelAnimationFrame(swipeRaf); cancelAnimationFrame(wheelRaf); wheelRaf = 0; wheelTarget = null;
        if (scrub) { dragging = true; anchor = null; strip.classList.add('scrubbing'); }
        document.body.classList.add('thumb-dragging');
        strip.classList.add('dragging');
      }
      if (scrub) { dragToCursor(ev.clientX); return; }
      const dx = lastX - ev.clientX, dt = Math.max(1, performance.now() - lastT);
      v = dx / dt * 16;
      scrollTo(Math.max(0, Math.min(Math.max(0, strip.scrollWidth - strip.offsetWidth), strip.scrollLeft + dx)));
      lastX = ev.clientX; lastT = performance.now();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
      grabOffset = null;
      if (moved) {
        if (scrub) { dragging = false; anchor = null; } else coast(v);
        document.body.classList.remove('thumb-dragging');
        strip.classList.remove('dragging', 'scrubbing');
      } else click(ev.clientX);
    };
    document.addEventListener('pointermove', move, { signal }); document.addEventListener('pointerup', up, { signal }); document.addEventListener('pointercancel', up, { signal });
  }
  let scrollRaf = 0;
  strip.addEventListener('scroll', () => {
    place();
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; enqueueNear(); prioritize(); });
  }, { passive: true, signal });
  function wheelGlide() {
    const max = Math.max(0, strip.scrollWidth - strip.clientWidth);
    wheelTarget = Math.max(0, Math.min(max, wheelTarget ?? strip.scrollLeft));
    const diff = wheelTarget - strip.scrollLeft, from = strip.scrollLeft;
    if (Math.abs(diff) >= 0.5) scrollTo(from + diff * 0.2);
    if (Math.abs(diff) < 0.5 || strip.scrollLeft === from) { scrollTo(wheelTarget); wheelRaf = 0; wheelTarget = null; return; }
    wheelRaf = requestAnimationFrame(wheelGlide);
  }
  strip.addEventListener('wheel', (e) => {
    if (strip.classList.contains('dragging')) return;   // mid-drag: the wheel scrolls the pages (the engine's)
    const max = strip.scrollWidth - strip.clientWidth;
    if (max <= 0) return;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    stopFollow(); cancelAnimationFrame(swipeRaf);
    if (wheelTarget === null) wheelTarget = strip.scrollLeft;
    wheelTarget = Math.max(0, Math.min(max, wheelTarget + d));
    if (!wheelRaf) wheelRaf = requestAnimationFrame(wheelGlide);
    e.preventDefault(); e.stopPropagation();
  }, { passive: false, signal });
  strip.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); interact(e); }, { signal });
  // a thumbnail the pointer rests on: the page a click there shows is read and decoded ahead
  let restTimer = 0;
  strip.addEventListener('pointermove', (e) => {
    clearTimeout(restTimer);
    if (dragging || e.buttons) return;
    const item = (e.target as Element).closest?.('.thumb-item') as HTMLElement | null;
    if (item) restTimer = window.setTimeout(() => { if (!stopped) host.rest(Number(item.dataset.idx)); }, 40);
  }, { signal });
  strip.addEventListener('pointerleave', () => clearTimeout(restTimer), { signal });
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('active'); document.body.classList.add('thumb-resizing');
    const startY = e.clientY, startH = height;
    const move = (ev: PointerEvent) => applyHeight(startH + (startY - ev.clientY) * (devicePixelRatio || 1));
    const up = (ev: PointerEvent) => {
      handle.releasePointerCapture(ev.pointerId);
      handle.classList.remove('active'); document.body.classList.remove('thumb-resizing');
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
      platform.kv.set({ readerThumbHeight: height });
      refreshSizes();
    };
    handle.addEventListener('pointermove', move, { signal }); handle.addEventListener('pointerup', up, { signal });
  }, { signal });
  window.visualViewport?.addEventListener('resize', () => refreshSizes(), { signal });

  // ── Pulled out of the progress bar (§7) ──
  const bar = {
    // the drag left the bar: the thumbnails take the scrub, coming out where closed
    start(press: BarPress) {
      press.out = true;
      if (!open) { press.opened = true; document.body.classList.add('thumb-revealing'); setOpen(true, false); }
      stopFollow(); cancelAnimationFrame(swipeRaf); cancelAnimationFrame(wheelRaf); wheelRaf = 0; wheelTarget = null;
      dragging = true;
      barPress = press;
      strip.classList.add('dragging', 'scrubbing');
    },
    // the middle of a page's segment is its thumb (and, in the strip, its top); from the first page's top to,
    // in the strip, the last page's bottom at the screen's
    scrub(press: BarPress, pos: number, clientX: number | null) {
      press.pos = pos; press.clientX = clientX;
      const count = n, last = count - 1;
      const end = host.strip() && count > 1 ? Math.max(0, host.endP() * (count - 1)) : last;
      const t = mapThrough(pos, anchoredPath([[0, -0.5], [count, Math.max(count - 0.5, end)]], press.anchor));
      scrubThumbsTo(Math.max(0, Math.min(end, t)), clientX);
    },
    // as far out as the drag has gone, back in as it comes back
    reveal(press: BarPress, past: number) {
      const shown = Math.min(height, Math.max(0, past) * (devicePixelRatio || 1));
      press.revealed = shown >= height;
      strip.style.height = `${shown}px`;
      html.style.setProperty('--thumb-shown', `${shown}px`);
    },
    end(press: BarPress) {
      dragging = false; barPress = null;
      strip.classList.remove('dragging', 'scrubbing');
      if (!press.opened) return;
      document.body.classList.remove('thumb-revealing');
      strip.style.height = ''; html.style.removeProperty('--thumb-shown');
      if (press.revealed) platform.kv.set({ readerThumbsOpen: true });
      else setOpen(false, false);
    },
    back(press: BarPress) {
      bar.end(press);
      press.out = press.opened = false;
      press.pos = null; press.anchor = null;
    },
  };

  return {
    isOpen: () => open,
    scrubbing: () => dragging,
    stopEase: () => stopScrubEase(),
    setOpen, applyHeight, warm, warmAround, bar,
    // the reader moved: strip, the proportion it is at now; page modes, the page shown
    moved(p: number | null) {
      highlight(host.cur());
      if (!open || !built()) return;
      if (dragging) return;
      if (host.strip()) { if (p !== null) setIndicator(p); }
      else { const local = host.cur() - base; if (local >= 0 && local < built()) followReader(leftOf(local) + geom().w / 2); }
    },
    // the page moved under a scrub by something else (the wheel): the scrub carries on from there
    scrolledUnder() { if (dragging) followScroll(); else stopScrubEase(); },
    scope() { if (!syncScope()) highlight(host.cur()); warm(); },
    // a page came (a gallery still downloading): its thumb is asked for again
    stored(gi: number) {
      const img = els.get(gi - base)?.firstElementChild as HTMLImageElement | undefined;
      if (img) { delete img.dataset.queued; if (open) enqueue(img); }
      warm();
    },
  };
}
