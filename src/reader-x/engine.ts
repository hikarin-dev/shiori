// reader-x/engine.ts — engine X's main thread (plans/reader-engine-x.md): the current engine's contract
// (startReader({ go, settings, keys }) → { stop }, in the same frame, putting back what it wrote on <html> and
// <body>), drawing the pages in one canvas run by a render worker (render-worker.ts) with decode threads of its
// own (decode-worker.ts). Here: the gallery opened (reader-opening.js, as the current engine does), the input
// (wheel, keys, the progress bar), where the camera goes, the page counter, the bar, reader settings and the
// keys list, the place saved, and the library's files read for the render worker as it asks for them.
//
// It hands a gallery to the current engine (`handOff`) only where it can't read it at all: not in the library,
// nothing of it to show, or nothing to draw with (not even a 2D canvas); every browser, GPU or none, runs it at the
// best tier it gives (render-thread.ts, gpu.ts).
import * as api from '@lib/api.js';
import { send as extSend } from '@lib/ext-bridge.js';
import { formatCount } from '@lib/format.js';
import { pickTitle } from '@lib/titles.js';
import * as platform from '@lib/platform.js';
import { imageToBlob } from '@lib/image-util.js';
import { imageSize } from '@lib/page-size.js';
import { initPageNav } from '@lib/page-nav.js';
import { takeOpening, readOpening, releaseOpening, pageSource } from '@lib/reader-opening.js';
import type { SettingsHost, SettingsValues, SettingsActions } from '@/routes/reader/settings-store';
import type { KeysHost } from '@/routes/reader/keys-store';
import { budget, burstBytes, fileReserveBytes } from './budget';
import { transferFile, type PageFile } from './page-file';
import { statsOpen, setStat, graphSample } from './stats';
import { wireSpeedDrag, speedLabel, autoPageSeconds } from '@lib/reader-speed-drag.js';
import { openPageMenu, closePageMenu, pageStatus, clearPageStatus } from '@lib/reader-page-menu.js';
import { openPageProperties, propertiesOpen, closePageProperties } from '@lib/reader-properties.js';
import { openFeedback, feedbackOpen, closeFeedback } from '@lib/reader-feedback.js';
import { feedbackKey, feedbackTarget } from '@lib/feedback.js';
import { studyFor, studyPrefs, picturesMissing, forgetStudy, loadStudyRecords, liveStudyPages, _setStudyTextSelectable } from '@lib/reader-study.js';
import { translationView } from '@lib/page-image.js';
import { toggleStats } from '@lib/reader-stats.js';
import { READER_DOCUMENT } from '@lib/reader.js';
import { readerGestures } from '@lib/reader-gestures.js';
import { sideNav } from './side-nav';
import { siteRoot } from '@/entry';
import { SN_PLAY, SN_PAUSE, TB_PLAY, TB_PAUSE } from '@lib/reader-icons.js';
import { textLayers, NEAR } from './layers';
import { sceneOf, sceneReader, faceSources, familiesOf } from './text-scene';
import { thumbStrip, type BarPress } from './thumbs';
import { notePictures, studyRecord, livePictures, studyPictures } from '@lib/reader-study.js';
import { t } from '@lib/i18n.js';
import { isStrip, rowFirst, rowLast, rowHeight, stripOffset, stripY, strip, rowAt, stripMax, stripPage, spreads, spreadOf, spreadBoxes, pageBox, room, roomW, centeredLeft, type View, type Dim, type Mode, type Fit, type Strip } from './layout';

export type Hosts = {
  go: (path: string) => void; settings: SettingsHost; keys: KeysHost;
  modeToast(mode: Mode | 'translate' | 'study' | 'off'): void;
};
// `replay`: what the person pressed, pressed again once the current engine has started.
export type HandOff = (reason: string, replay?: () => void) => void;

// dim pages: a percentage, never past 80 (a page dimmed further reads as one not loaded: the current engine's)
const DIM_MAX = 80;
const dimOf = (v: unknown) => Math.max(0, Math.min(DIM_MAX, Math.round(Number(v) || 0)));
const ZOOM_MIN = 0.4, ZOOM_MAX = 3, ZOOM_STEP = 0.1, URL_SYNC_MS = 100;
// the current engine's input figures: a click-held (or a page all on screen's) wheel travels CLICK_WHEEL_STEP px for
// a page, a delta of CLICK_WHEEL_NOTCH_MIN or more being one notch; W/S scroll KEY_SCROLL px a frame with Shift,
// half without; Page Up/Down a screen less an eighth, as the browser scrolls
const CLICK_WHEEL_STEP = 60, CLICK_WHEEL_NOTCH_MIN = 30, KEY_SCROLL = 22, PAGE_KEY = 0.875;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// What this engine writes on <html> and <body> is put back as it was by stop: the current engine's names
// (READER_DOCUMENT, the navigation's among them) and the title.
// what views the gallery last open has, kept for the engine started again in another view (setView)
let viewsOf: { gid: string; translatable: boolean; studyable: boolean } | null = null;
// Where the render thread runs: a worker of its own (the canvas handed to it), else the page itself, where the
// browser can't hand a canvas to a worker or the worker didn't start (kept for the page's life: a worker that
// failed once fails again)
let workerFailed = false;
const onPage = () => workerFailed || typeof HTMLCanvasElement.prototype.transferControlToOffscreen !== 'function' || localStorage.getItem('shiori:readerEngineXThread') === '"main"';
// The render thread run on the page: its messages each way a task apart, as a worker's are
async function renderOnPage(): Promise<Worker> {
  const { renderThread } = await import('./render-thread');
  let out: ((e: MessageEvent) => void) | null = null;
  const scope = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    postMessage: (m: unknown) => queueMicrotask(() => out?.({ data: m } as MessageEvent)),
    requestAnimationFrame: (fn: (t: number) => void) => requestAnimationFrame(fn),
  };
  renderThread(scope);
  return {
    postMessage: (m: unknown) => queueMicrotask(() => scope.onmessage?.({ data: m } as MessageEvent)),
    set onmessage(fn: ((e: MessageEvent) => void) | null) { out = fn; },
    onerror: null,
    terminate() { scope.onmessage = null; out = null; },
  } as unknown as Worker;
}
function keepDocument() {
  const at = ([[document.documentElement, READER_DOCUMENT.html], [document.body, READER_DOCUMENT.body]] as const).map(([el, names]) => ({
    el, names, classes: names.classes.filter((c) => el.classList.contains(c)),
    data: Object.fromEntries(names.data.map((k) => [k, el.dataset[k]])),
    style: Object.fromEntries(names.style.map((p) => [p, el.style.getPropertyValue(p)])),
  }));
  return () => {
    for (const { el, names, classes, data, style } of at) {
      for (const c of names.classes) el.classList.toggle(c, classes.includes(c));
      for (const k of names.data) { if (data[k] === undefined) delete el.dataset[k]; else el.dataset[k] = data[k]; }
      for (const p of names.style) { if (style[p]) el.style.setProperty(p, style[p]); else el.style.removeProperty(p); }
    }
  };
}

// `restart`: this engine started again (a view turned on or off: its pages are read anew).
export function startReaderX({ go, settings, keys, modeToast }: Hosts, handOff: HandOff, restart: () => void): { stop(): void } {
  const html = document.documentElement;
  const was = { title: document.title, doc: keepDocument() };
  const abort = new AbortController();
  const signal = abort.signal;
  let stopped = false;
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number) => { const id = window.setTimeout(() => { timers.delete(id); if (!stopped) fn(); }, ms); timers.add(id); return id; };
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const [loadingScreen, pageCounter, modeToggle, bottombar, scrubSegments, scrubView, scrubTip, viewport] =
    ['loadingScreen', 'pageCounter', 'modeToggle', 'bottombar', 'scrubSegments', 'scrubView', 'scrubTip', 'viewport'].map((id) => $(id));
  html.classList.add('reader-engine-x');   // which engine runs, seen in the debug view's colour
  const endPageNav = initPageNav((path: string) => { flushUrl(); go(path); });

  const params = new URLSearchParams(location.search);
  const gid = params.get('g') || '';
  const pageParam = params.get('page') || params.get('p') || '';

  // The side navigation, when it is the one chosen (side-nav.ts); the top bar otherwise.
  const sn = sideNav(signal, gid, {
    mode: (next) => setMode(next), settings: () => setSettingsOpen(!settingsOpen), keys: () => setKeysOpen(!keysOpen),
    top: () => backToTop(), fit: () => actions.fit(fit === 'height' ? 'width' : 'height'), room: () => relaid(),
    stepChapter: (d) => stepChapter(d), pickChapter: (k) => { if (scoped) { if (k !== scoped.at) openChapter(scoped.list[k]); } else if (chs[k]) goTo(chs[k].start, true); },
    other: (id) => (id === 'snTranslate' ? setView(translated ? 'off' : 'translate') : id === 'snStudy' ? setView(studyOn ? 'off' : 'study') : id === 'snThumbs' && th?.setOpen(!th.isOpen())),
  });
  // (started again in another view, the gallery's views are known already: its buttons stay pressable throughout)
  let translatable = viewsOf?.gid === gid && viewsOf.translatable, studyable = viewsOf?.gid === gid && viewsOf.studyable;
  function syncSide() {
    if (!count) return;
    // the top bar's view toggle, as the current engine shows it (_updateViewToggle, _syncStudyAvailability)
    const vt = $('viewToggle'), state = studyOn ? 'study' : translated ? 'translate' : 'off';
    vt.style.display = translatable || studyable ? '' : 'none';
    if (vt.dataset.state !== state) { vt.classList.add('no-slide'); if (state !== 'off') vt.dataset.pos = state; vt.dataset.state = state; }
    $('translateSeg').classList.toggle('active', translated); $('studySeg').classList.toggle('active', studyOn);
    $('scrollTopBtn').classList.toggle('visible', !!S && camY > 400);   // (the top bar's go-to-top, over the strip)
    sn.sync({ mode, fit, zoom: scaleNow(), zoomMin: ZOOM_MIN, zoomMax: isStrip(mode) ? 1 : ZOOM_MAX, counter: pageCounter.textContent || '',
      topUsable: !!S && camY > 400, translatable, studyable, translated, study: studyOn, thumbs: !!th?.isOpen() });
  }

  // ── State ──
  let count = 0, cur = 0;                 // pages, and the page being read (0-based)
  let dims: (Dim | undefined)[] = [];
  let urls: string[] = [];
  let meta: { title?: unknown; source?: string; sourceId?: string } | null = null;
  let mode: Mode = 'strip', fit: Fit = 'off', zoom = 1, gap = 4, fitMax = 1, rtl = false, cover = false, smooth = true;
  let debugLoaded = false, dimValue = 0;
  let medRatio = 0, missing = 0;   // a page still to come's shape (the median page's)
  const growing = new Set<string>();   // the chapters (a gallery: its one) of no declared length, growing as their pages come
  let saved: Record<string, any> = {};
  // A series read as one (the current engine's _chapters): every chapter's pages back to back, each chapter its
  // gallery, its first page in them and its length; a single gallery is one. The counter, the bar, the thumbnails,
  // the address and the place saved speak in the chapter the page being read is in (chI: cb, cn).
  type Chapter = { id: string; num: number; kind?: string; title: string; start: number; count: number; meta: any };
  let chs: Chapter[] = [], series: { ownerId?: string } | null = null, seriesTotal = 0, chI = -1, cb = 0, cn = 0;
  let cards = false;   // chapter transitions (Settings → Reader): the strip's card under a chapter, page modes' transition page
  const chAt = (i: number) => { let lo = 0, hi = chs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (chs[m].start <= i) lo = m; else hi = m - 1; } return Math.max(0, lo); };
  const gidOf = (i: number) => chs[chAt(i)]?.id ?? gid;
  const numOf = (i: number) => i - (chs[chAt(i)]?.start ?? 0) + 1;
  // A series read a chapter at a time in the strip (Settings → Reader, the current engine's per-chapter flow): the
  // strip is the chapter alone, its card under its last page; the series' chapters are listed (the pill, the cards'
  // before and after), and one picked is opened in the strip in its place
  let scoped: { list: Chapter[]; at: number } | null = null;
  function openChapter(c: Chapter | undefined) {
    if (!c) return;
    saveProgress(); flushUrl();
    try { const u = new URL(location.href); u.searchParams.set('g', c.id); u.searchParams.set('page', '1'); u.searchParams.delete('p'); history.replaceState(history.state, '', u); } catch {}
    restart();
  }
  const chLabel = (c: Chapter) => t(c.kind === 'volume' ? 'rd.vol_n' : 'rd.ch_n', { n: c.num });
  let S: Strip | null = null, SP: number[][] = [];
  let camY = 0, camX = 0, spread = 0;               // the camera's target: strip y, or a spread and a y within it
  let worker: Worker | null = null;
  const decoders: Worker[] = [];
  let firstBlob: { i: number; blob: Blob } | null = null;
  // the thumbnail strip (thumbs.ts), once the gallery is open; a clicked thumb's row, while the pages glide to it;
  // when the pages last moved fast or turned (no thumbnails made meanwhile)
  let th: ReturnType<typeof thumbStrip> | null = null;
  let pickY: number | null = null, busyAt = 0, lastShown = { y: 0, t: 0 };
  let drawnNow = '';   // the pages the last frame showed sharp (render worker: drawn), for tests and benches
  const B = budget(Number(localStorage.getItem('shiori:readerEngineXThreads')) || null);

  // ── The view ──
  // the room the pages leave on the window's edges: a pinned top bar's, and the progress bar's line where it stands
  // at the top (under no pinned top bar) or the bottom (the current engine's --reader-fit-page-height)
  const line = () => 3 / (devicePixelRatio || 1);
  const barAt = () => bottombar.dataset.position;
  const top = () => sn.topRoom() || (barAt() === 'top' ? line() : 0);
  // Use the same fixed-width reader viewport as Classic. The body's scrollbar padding
  // can still describe the previous mode until the next ResizeObserver delivery.
  // (the window's size as CSS lays the pages out, to the fraction: innerHeight and clientWidth are whole CSS px, and at
  // a pixel ratio of 1.25 a page fitted to the height came out 0.3 px larger than the reader's own (100vh, 100%);
  // the height is a 100vh box's, scrollbars in as 100vh has them (the visual viewport's leaves a scrollbar out))
  const vhProbe = document.createElement('div');
  vhProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:100vh;visibility:hidden;pointer-events:none';
  document.body.appendChild(vhProbe);
  signal.addEventListener('abort', () => vhProbe.remove());
  const exactW = () => viewport.getBoundingClientRect().width || html.clientWidth || innerWidth;
  const exactH = () => vhProbe.getBoundingClientRect().height || innerHeight;
  const viewOf = (): View => ({ mode, fit, zoom, gap, fitMax, rtl, cover, vw: exactW(), vh: exactH(), top: top(), bottom: barAt() === 'bottom' ? line() : 0,
    left: barAt() === 'left' ? line() : 0, right: barAt() === 'right' ? line() : 0, ratio: medRatio, dpr: devicePixelRatio || 1,
    ...(series ? { chapters: chs.map((c) => c.start), cards: cards && !isStrip(mode), divider: (cards || !!scoped) && isStrip(mode) ? dividerH() : 0 } : {}) });
  let V = viewOf();
  const relayout = () => {
    // what the reader's stylesheet reads off the document, as the current engine writes it: the document scrolls
    // (the scroll standing for the camera), the fit, the page direction, a device pixel's size in CSS px
    for (const el of [html, document.body]) el.classList.add('reader-scroll');
    document.body.classList.toggle('reader-fit-width', fit === 'width');
    document.body.classList.toggle('reader-fit-height', fit === 'height');
    document.body.classList.toggle('reader-page-rtl', rtl);
    html.style.setProperty('--zoom-inv', String(1 / (devicePixelRatio || 1)));
    V = viewOf(); S = isStrip(mode) ? strip(V, dims) : null; SP = isStrip(mode) ? [] : spreads(V, count);
    placeCanvas();
    // (the text layers take their pages' new sizes once a zoom settles; their text, drawn by the render thread from
    // the page's own measure, scales with its page meanwhile and never waits for them)
    if (layers) { clearTimeout(sizeTimer); sizeTimer = window.setTimeout(() => textNear(true), 100); }
  };
  let sizeTimer = 0;
  const scrollMax = () => (S ? stripMax(V, S) : spreadBoxes(V, SP[spread] || [], dims).scroll);
  // a spread's first page; a transition page's, its chapter's last
  const lead = (s: number) => SP[s]?.[0] ?? SP[s - 1]?.at(-1) ?? 0;
  const onCard = () => !S && !!SP[spread] && !SP[spread].length;
  const pageAtCam = () => (S ? stripPage(V, S, camY) : lead(spread));

  // (each view sent numbered: where the render thread tells the camera is shown, it says by which view, and a report
  // by a view since replaced is left: its y is the layout before's, and scrolled to, the page went back to where it
  // was a zoom step before and on again, a rubber band through a burst of zoom steps)
  let viewGen = 0;
  function sendView(pair?: number) { worker?.postMessage({ type: 'view', view: V, pair, dpr: devicePixelRatio || 1, pz: pinched(), gen: ++viewGen }); }
  // ── Pinch-zoomed (a touch screen's pinch, the browser's own zoom of what is shown, as in the current engine): the
  // canvas covers what is seen of the window, at the screen's pixels, so the pages are drawn sharp at the zoom
  // (each kept at its shown size times the zoom, never more than its own) rather than the window's picture enlarged;
  // its pixels are as many as unzoomed. The text over the pages is the browser's, zoomed by it.
  const vv = window.visualViewport;
  const pinched = () => (vv && vv.scale > 1.001 ? { x: vv.offsetLeft, y: vv.offsetTop, k: vv.scale } : { x: 0, y: 0, k: 1 });
  function placeCanvas() {
    const p = pinched();
    canvas.style.left = `${p.x}px`; canvas.style.top = `${p.y}px`;
    canvas.style.width = `${V.vw / p.k}px`; canvas.style.height = `${V.vh / p.k}px`;
  }
  let pinchK = 1;
  const onPinch = () => { const p = pinched(); if (p.k === 1 && pinchK === 1) return; pinchK = p.k; placeCanvas(); sendView(); };
  vv?.addEventListener('resize', onPinch, { signal });
  vv?.addEventListener('scroll', onPinch, { signal });
  // (smoothly: a step or a jump, which glides where smooth page scrolling is on; 'wheel': the wheel's own
  // scrolling, which the browser eases whatever that setting says, in the current engine)
  // ── The window's own scroll, standing for the camera: the document is as tall (and, a spread zoomed past the
  // window, as wide) as what the camera can travel, so the scrollbars, native or drawn (scrollbar.js), show where
  // it is and move it when dragged, as in the current engine. The camera drives it (the position shown, from the
  // render worker, as it glides); a scroll this engine didn't make (a scrollbar dragged) moves the camera there.
  const scroller = document.createElement('div');
  scroller.className = 'rx-scroll';
  scroller.style.cssText = 'position:relative;pointer-events:none;visibility:hidden';
  viewport.appendChild(scroller);
  signal.addEventListener('abort', () => { scroller.remove(); });
  let docW = -1, docH = -1, wantX = 0, wantY = 0;
  const overAcross = () => (S ? 0 : spreadBoxes(V, SP[spread] || [], dims).over);
  function sizeDoc() {
    // (less what stands above it in the document: a pinned top bar keeps its place in the flow)
    const above = scroller.getBoundingClientRect().top + scrollY;
    // (across: the window's width, as CSS has it (100 %: the browser's zoom narrowing the window narrows it in the same
    // frame; a width in px, set as the window resized, overflowed for the frames until then, a scrollbar across
    // coming and going), and as much again as a spread zoomed past the window is wider)
    const h = Math.round(innerHeight + scrollMax() - above), w = Math.round(overAcross());
    if (h !== docH) { docH = h; scroller.style.height = `${h}px`; }
    if (w !== docW) { docW = w; scroller.style.width = w > 0 ? `calc(100% + ${w}px)` : ''; }
  }
  function shownAt(m: { y: number; x: number; s: number }) {
    wantY = Math.round(m.y); wantX = Math.round(m.x + overAcross() / 2);
    if (Math.abs(scrollY - wantY) >= 1 || Math.abs(scrollX - wantX) >= 1) window.scrollTo(wantX, wantY);
    syncBand(m.y);
    // the strip flying (some 25 screens a second, as the current engine's _stripFlying): no thumbnails made
    const now = performance.now();
    if (Math.abs(m.y - lastShown.y) > 25 * V.vh * Math.max(1, now - lastShown.t) / 1000) busyAt = now;
    lastShown = { y: m.y, t: now };
    gestures.refresh();
    if (S && th) { th.moved(propOf(m.y)); if (pickY !== null && Math.abs(m.y - pickY) < 1) pickY = null; }
    if (Math.abs(m.y - camY) < 0.01 && html.classList.contains('reader-strip-gliding')) html.classList.remove('reader-strip-gliding');
    if (missing) placeSpinners();
    if (series) placeCards();
  }
  // the pointer rests where a press would show page i (the bar, a thumbnail): it is read and decoded ahead
  const rest = (i: number) => worker?.postMessage({ type: 'rest', i });
  // the strip's place as the thumbnails read it (the current engine's _scrollYToProportion): page i's top at
  // the reading line is i / (count - 1), and past the last page's top it goes on through that page
  // (a series: within the chapter being read, its first page's top 0 and its last page's 1)
  function propOf(y: number) {
    if (!S || cn < 2) return 0;
    const L = cb + cn - 1, i = Math.max(cb, Math.min(L, rowAt(S, y)));
    if (y < S.y[cb]) return 0;
    if (S.x) return Math.min(cn, stripOffset(S, y) - cb) / (cn - 1);
    if (i >= L) return (cn - 1 + Math.max(0, Math.min(1, (y - S.y[L]) / Math.max(1, S.h[L])))) / (cn - 1);
    return (i - cb + Math.max(0, Math.min(1, (y - S.y[i]) / Math.max(1, S.y[i + 1] - S.y[i])))) / (cn - 1);
  }
  function yOfProp(p: number) {
    if (!S || cn < 2) return S ? S.y[cb] ?? 0 : 0;
    const L = cb + cn - 1, at = Math.max(0, Math.min(cn, p * (cn - 1)));
    if (S.x) return stripY(S, cb + at);
    if (at > cn - 1) return S.y[L] + (at - (cn - 1)) * S.h[L];
    const i = cb + Math.min(cn - 2, Math.floor(at));
    return S.y[i] + (at - (i - cb)) * (S.y[i + 1] - S.y[i]);
  }
  window.addEventListener('scroll', () => {
    if (!worker || (Math.abs(scrollY - wantY) <= 1.5 && Math.abs(scrollX - wantX) <= 1.5)) return;
    wantY = scrollY; wantX = scrollX;
    camY = scrollY; camX = scrollX - overAcross() / 2;
    sendCam(false, true);
  }, { passive: true, signal });
  let sentY = 0, sentS = 0;
  // (exact: the browser scrolled the document, a scrollbar dragged or a touch's pan: the camera goes there at once)
  // (laid: where a layout change (a zoom) puts the camera, the same point on the reading line: there at once, not a move)
  function sendCam(smoothly: boolean | 'wheel' = false, exact = false, laid = false, pageStep = false, slide: { side: number; offset: number } | null = null) {
    pickY = null;   // (another move: the pages no longer glide to a clicked thumb)
    camY = Math.max(0, Math.min(scrollMax(), camY));
    if (camY > sentY || spread !== sentS) sn.movedOn();   // (an unpinned top bar goes as the pages move on)
    sentY = camY; sentS = spread;
    const glide = smoothly === true && smooth && !reducedMotion();
    worker?.postMessage({ type: 'cam', ty: camY, x: camX, s: spread, smooth: smoothly === 'wheel' || glide, exact, laid, pageStep, slide });
    html.classList.toggle('reader-strip-gliding', !!S && glide);   // (the strip gliding to a page, as the current engine marks it)
    sizeDoc();
    const page = pageAtCam();
    if (page !== cur && !th?.scrubbing()) { cur = page; pageChanged(); }   // (mid-scrub the counter is the scrub's: aim)
    syncSide();
  }

  // ── Turning and scrolling ──
  function goTo(i: number, smoothly = false, pageStep = false) {
    th?.stopEase();   // (a let-go scrub still easing gives way to a glide or a jump)
    i = Math.max(0, Math.min(count - 1, i));
    if (S) { camY = S.y[i]; cur = rowFirst(S, i); sendCam(smoothly, false, false, pageStep); pageChanged(); return; }
    const s = spreadOf(SP, i);
    if (s !== spread) { spread = s; camY = 0; camX = 0; }
    cur = lead(spread);
    sendCam();
    pageChanged();
  }
  // (held: a key's own repeat, which stops at a chapter's edge, or on its transition page; a fresh press goes on)
  function turn(dir: number, held = false, offset = 0, skim = false) {
    th?.stopEase();
    if (S) {
      const next = dir > 0 ? rowLast(S, cur) + 1 : rowFirst(S, cur) - 1;
      if (held && chAt(next) !== chAt(cur)) return;
      goTo(next, true, true);
      return;
    }
    if (held && onCard()) return;
    const s = Math.max(0, Math.min(SP.length - 1, spread + dir));
    if (s === spread || (held && SP[s].length && chAt(lead(s)) !== chAt(lead(spread)))) {
      if (offset) worker?.postMessage({ type: 'swipe', dir: 0 });
      return;
    }
    const slide = !skim && !held && !onCard() && SP[s].length && pinched().k === 1
      ? gestures.slide(dir, offset) : null;
    spread = s; camX = 0; camY = 0;   // (a turn lands on the spread's top, either way, as the current engine's does)
    cur = lead(spread);
    sendCam(false, false, false, false, slide); gestures.sync(); pageChanged();
  }
  // the chapter before or after the one being read, from its first page (the keys [ and ], the side pill's arrows,
  // a transition card's)
  function stepChapter(d: number) {
    if (scoped) { openChapter(scoped.list[scoped.at + d]); return; }
    const c = chs[chAt(cur) + d];
    if (c) goTo(c.start, true);
  }
  // across: a spread wider than the window (zoomed in), either way from its middle
  function panBy(dx: number) {
    if (S) return;
    const over = spreadBoxes(V, SP[spread] || [], dims).over;
    const x = Math.max(-over / 2, Math.min(over / 2, camX + dx));
    if (x !== camX) { camX = x; sendCam(); }
  }
  function scrollBy(dy: number, smoothly: boolean | 'wheel') {
    // (a glide under way stops where it is shown: the wheel or a key takes over from there, as a scroll stops a
    // smooth scroll in the current engine)
    if (html.classList.contains('reader-strip-gliding')) camY = lastShown.y;
    camY += dy;
    sendCam(smoothly);
  }

  // ── The counter, the bar, the address, the place ──
  let segs: HTMLElement[] = [];
  // Where the bar stands (Reader settings → Progress bar), as the current engine places it (_applyReaderProgressPosition)
  const vertical = () => bottombar.dataset.position === 'left' || bottombar.dataset.position === 'right';
  function placeBar(edge: string) {
    if (!['top', 'bottom', 'left', 'right', 'off'].includes(edge)) edge = 'bottom';
    bottombar.dataset.position = edge;
    document.body.dataset.bar = edge;
    bottombar.classList.toggle('hidden', edge === 'off');
    document.body.classList.toggle('bar-hidden', edge !== 'bottom');
    html.style.setProperty('--botbar-visual-h', edge === 'bottom' ? 'calc(var(--botbar-h) * var(--zoom-inv, 1))' : '0px');
    for (const side of ['top', 'left', 'right']) html.style.setProperty(`--bar-${side}-room`, edge === side ? 'calc(var(--botbar-h) * var(--zoom-inv, 1))' : '0px');
    if (count) buildBar();
    shownRange = null;
  }
  function buildBar() {
    const frag = document.createDocumentFragment();
    segs = [];
    for (let k = 0; k < cn; k++) {   // (the chapter's pages: segment k is page cb + k)
      const s = document.createElement('span');
      s.className = urls[cb + k] ? 'scrub-segment cached' : 'scrub-segment';
      s.dataset.n = formatCount(k + 1);
      frag.appendChild(s); segs.push(s);
    }
    scrubSegments.replaceChildren(frag);
    shownRange = null;
    bottombar.setAttribute('aria-valuemax', String(cn));
    syncDense();
  }
  // too many pages for the bar's length: below 5 device pixels a page it drops the gaps (the current engine's _syncBarDensity)
  function syncDense() {
    const r = scrubSegments.getBoundingClientRect();
    bottombar.classList.toggle('dense', cn > 0 && (vertical() ? r.height : r.width) * (devicePixelRatio || 1) / cn < 5);
  }
  let shownRange: [number, number] | null = null;
  function syncBar() {
    const visible = S ? [rowFirst(S, cur), rowLast(S, cur)] : onCard() ? [cur] : (SP[spread] || [cur]);
    const shown = visible.map(i => i - cb);   // (the chapter's own)
    const first = Math.max(0, Math.min(...shown)), last = Math.min(cn - 1, Math.max(...shown));
    const from = shownRange ? Math.max(0, Math.min(first, shownRange[0])) : 0, to = shownRange ? Math.min(cn - 1, Math.max(last, shownRange[1])) : cn - 1;
    for (let i = from; i <= to; i++) { segs[i]?.classList.toggle('visited', i < first); segs[i]?.classList.toggle('active', i >= first && i <= last); }
    shownRange = [first, last];
    bottombar.setAttribute('aria-valuenow', String(first + 1));
    syncBand(camY);
  }
  // the band: what the screen shows, fractions of a page included (the strip: as the camera is shown, gliding)
  function syncBand(y: number) {
    // (page modes: one range a page, the line between a spread's two drawn by reader.css)
    const inCh = (f: number) => Math.max(0, Math.min(cn, f - cb));
    const ranges: [number, number][] = S ? [[inCh(frac(y)), inCh(frac(y + room(V)))]] : [...(onCard() ? [] : SP[spread] || [cur])].sort((p, q) => p - q).map((i) => [i - cb, i - cb + 1]);
    while (scrubView.children.length < ranges.length) { const band = document.createElement('div'); band.className = 'scrub-view'; scrubView.appendChild(band); }
    [...scrubView.children].forEach((band, k) => {
      const r = ranges[k];
      const css = !r ? 'display:none' : vertical() ? `top:${r[0] / cn * 100}%;height:${Math.max(0, r[1] - r[0]) / cn * 100}%` : `left:${r[0] / cn * 100}%;width:${Math.max(0, r[1] - r[0]) / cn * 100}%`;
      if ((band as HTMLElement).style.cssText !== css) (band as HTMLElement).style.cssText = css;
    });
  }
  const frac = (y: number) => S && count ? stripOffset(S, y, false) : 0;
  let barQueued = false;
  function pageChanged() {
    syncChapter();
    if (series && !S) placeCards();
    pageCounter.firstChild!.nodeValue = `${formatCount(cur - cb + 1)} / ${formatCount(cn)}`;
    syncSide(); if (fit !== 'off') syncZoom();
    if (!S) { busyAt = performance.now(); th?.moved(null); }   // (page modes: turning pages, no thumbnails made meanwhile)
    th?.warm();   // (the pages nearest the new one get their thumbnails next)
    if (!barQueued) { barQueued = true; requestAnimationFrame(() => { barQueued = false; if (!stopped) syncBar(); }); }
    syncUrl(); noteProgress();
  }
  let urlTimer = 0, urlAt = 0;
  function syncUrl() { if (!urlTimer) urlTimer = later(writeUrl, Math.max(0, urlAt + URL_SYNC_MS - performance.now())); }
  function writeUrl() {
    urlTimer = 0; urlAt = performance.now();
    try {
      const u = new URL(location.href);
      u.searchParams.set('g', gidOf(cur)); u.searchParams.set('page', String(numOf(cur))); u.searchParams.delete('p');
      if (u.href !== location.href) history.replaceState(history.state, '', u);
    } catch {}
  }
  function flushUrl() { if (urlTimer) { clearTimeout(urlTimer); timers.delete(urlTimer); writeUrl(); } }
  let progressTimer = 0, progressDue = false, toldPos = -1;
  function noteProgress() {
    progressDue = true;
    clearTimeout(progressTimer);
    progressTimer = later(saveProgress, 1000);
    if (meta?.source && toldPos !== cur) { toldPos = cur; extSend({ type: 'EXT_READER_POSITION', galleryId: gidOf(cur), source: meta.source, sourceRef: meta.sourceId || gidOf(cur), page: numOf(cur) }); }
  }
  function saveProgress() {
    clearTimeout(progressTimer);
    if (!progressDue || !count) return;
    progressDue = false;
    api.personal.read(gidOf(cur), numOf(cur), cn).catch(() => {});
  }
  window.addEventListener('pagehide', saveProgress, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveProgress();
    worker?.postMessage({ type: 'hidden', hidden: document.hidden });
    if (!document.hidden) pumpFiles();
  }, { signal });

  // ── Files for the render worker: read from the library in the order it asks, a few at a time ──
  let want: number[] = [];
  const reading = new Set<number>();
  const READS = 4;
  // (files sent, counted; each page's last by its count: a list asked for before its file came (the render thread
  // tells how many it had, got) isn't read again, nor one asked for again as it was being read. Over the desktop
  // library's link, where a read takes 10-170 ms, every page's file was read twice)
  let filesSent = 0;
  const sentAt = new Map<number, number>();
  const readLog: [number, number][] = [];   // files read: when, bytes (stats for nerds' library read speed)
  const revisions = new Map<number, number>();   // incremented when a stored translation replaces a pending read
  const readingP = new Map<number, Promise<unknown>>();   // (a page's file being read: its study pictures come with it)
  function pumpFiles() {
    if (document.hidden) return;
    while (reading.size < READS) {
      const i = want.find((k) => !reading.has(k) && urls[k]);   // (a page still to come is read once it comes: stored())
      if (i === undefined) return;
      want = want.filter((k) => k !== i);
      reading.add(i);
      const pic = picOf();   // (the picture this view shows: a file read for a view since left is let go)
      const started = performance.now();
      queueLog?.push([performance.timeOrigin + started, pic, 'read', [i]]);
      const p = readFile(i);
      readingP.set(i, p);
      p.then((blob) => {
        reading.delete(i);
        if (stopped) return;
        queueLog?.push([performance.timeOrigin + performance.now(), pic, blob && readingP.get(i) === p ? 'post' : 'discard', [i]]);
        if (readingP.get(i) !== p) { pumpFiles(); return; }
        readingP.delete(i);
        if (blob && statsOpen()) readLog.push([performance.now(), blob.size]);
        sentAt.set(i, ++filesSent);
        want = want.filter((k) => k !== i);
        worker?.postMessage({ type: 'file', i, blob, pic, readMs: performance.now() - started }, transferFile(blob));
        pumpFiles();
      });
    }
  }
  // (until the gallery is open, the view asked for last: a press on T, B or their buttons as the engine starts
  // again counts from there, as the current engine's does at once)
  const askedView = (() => { try { return JSON.parse(localStorage.getItem('shiori:readerView') || '"off"'); } catch { return 'off'; } })();
  let opened = false;
  const showView = (view: string) => {
    for (const [id, seg, v, can] of [['snTranslate', 'translateSeg', view === 'translate', translatable], ['snStudy', 'studySeg', view === 'study', studyable]] as const) {
      const b = $(id);
      if (b) { b.classList.toggle('is-on', v); b.setAttribute('aria-pressed', String(v)); if (translatable || studyable) { b.hidden = false; (b as HTMLButtonElement).disabled = !can; } }
      $(seg)?.classList.toggle('active', v);
    }
  };
  showView(askedView);
  let translated = askedView === 'translate', studyOn = askedView === 'study', textOn = false, display: 'image' | 'text' = 'image';   // the translation view, its pictures (text over the page hands over still)
  // the picture a view shows (original, translated, the clean page under a translation's text), and the view
  // (study mode with both sides as text: its balloons over the clean page, as the current engine's study-page-bg)
  const studyClean = () => saved.readerStudyOriginal === 'text' && saved.readerStudyDisplay === 'text';
  const picOf = () => (translated ? (display === 'text' ? 'c' : 't') : studyOn && studyClean() ? 'c' : 'o');
  const keyOf = () => (studyOn ? 'study' : translated ? `tr-${display}` : 'off');
  // a page's own picture, for its thumbnail
  async function readOriginal(i: number): Promise<Blob | null> {
    try { const rec = await api.pages.get(gidOf(i), numOf(i), urls[i], ['blob']); return rec ? await imageToBlob(rec.blob ?? rec.dataUrl) : null; } catch { return null; }
  }
  function fieldsFor(i: number): string[] {
    if (studyOn) {
      if (studyClean()) return studyFor(urls[i])?.bg ? ['studyBg'] : ['blob', 'studyBg'];
      return ['blob', ...studyPictures()];
    }
    if (!translated) return ['blob'];
    const study = studyFor(urls[i]);
    if (!study) return ['translated', 'blob'];
    // (its balloons' text pictures only where they are drawn: overlay 'images'; text drawn as text needs none of them,
    // and reading them made a page's read some 350 ms against 4 for its picture alone)
    const { source, overlay } = translationView(study, display);
    return source === 'translated' ? ['translated'] : source === 'bg' ? (overlay === 'images' ? ['studyBg', 'texts'] : ['studyBg']) : ['blob'];
  }
  // The pictures a page's text layer shows, of its record: a translation's text set as text over its clean page
  // shows none (the clean page is the page's own picture here), so none is kept for it nor read for it (layers.ts)
  function layerPictures(i: number, rec: any) {
    if (studyOn && studyClean()) return { studyBg: null, bubbles: [] };
    const study = !studyOn && translated ? studyFor(urls[i]) : null;
    return study && translationView(study, display).overlay !== 'images' ? { studyBg: null, bubbles: [] } : rec;
  }
  async function readFile(i: number): Promise<PageFile | null> {
    if (firstBlob?.i === i) { const b = firstBlob.blob; firstBlob = null; return b; }
    const rev = revisions.get(i), key = keyOf();
    try {
      // a translation: the picture the view shows (pageSource: the translated one, or the clean background its text
      // goes over), with the study pictures its layer shows (notePictures); study mode: the original, and those
      // (only the pictures the view shows, as the current engine's _picturesFor: a translation read with its original
      // and its clean page besides took twice the reads, and the strip outran them)
      let rec = await api.pages.forDecoder(gidOf(i), numOf(i), urls[i], fieldsFor(i));
      if (rec && translated && !pageSource(rec, true, display)) rec = await api.pages.forDecoder(gidOf(i), numOf(i), urls[i], ['blob']);
      const srcOf = (r: any) => r && (translated ? pageSource(r, true, display) || r.blob || r.dataUrl : (studyOn && studyClean() && r.studyBg) || (r.blob ?? r.dataUrl));
      // (a library that sends only the pictures asked for (the desktop library's) has each other one as true: read
      // before the page's study record was in (a view switched to as the gallery opens), the picture the view shows
      // wasn't asked for, and true read as an address gave the page's HTML, a picture never decoded, the page grey
      // for good (2026-12-17))
      if (srcOf(rec) === true) rec = await api.pages.get(gidOf(i), numOf(i), urls[i], studyOn ? ['blob', 'studyBg', 'texts'] : ['translated', 'studyBg', 'blob']);
      if (stopped) return null;
      if (revisions.get(i) !== rev) return picOf() === 'o' && (rec?.blob instanceof Blob || rec?.blob?.data instanceof Uint8Array) ? rec.blob : null;
      if (rec && rec.translated == null && rec.studyBg == null) readPlain.add(i); else readPlain.delete(i);
      if (rec && textOn && keyOf() === key) {
        const layers = layerPictures(i, rec);
        // A late view change can make the same background a layer image.
        // Layer URLs need their own Blob before the buffer moves away.
        const bg = layers.studyBg;
        notePictures(urls[i], bg?.data instanceof Uint8Array ? { ...layers, studyBg: new Blob([bg.data], { type: bg.type }) } : layers);
      }
      const src = srcOf(rec);
      if (src?.data instanceof Uint8Array) return src;
      return src && src !== true ? await imageToBlob(src) : null;
    } catch { return null; }
  }

  // ── Reader settings and the keys list ──
  let settingsOpen = false, keysOpen = false;
  const speed = () => Number(saved.readerAutoScrollSpeed) || 150;   // auto-play's, px a second (Reader settings)
  const values = (): SettingsValues => ({
    mode, fit, zoom: { scale: scaleNow(), min: ZOOM_MIN, max: isStrip(mode) ? 1 : ZOOM_MAX },
    gap, dim: dimValue, dimMax: DIM_MAX, speed: speed(), speedLabel: speedLabel(speed(), mode),
    pageDirection: rtl ? 'rtl' : 'ltr', coverOffset: cover, smoothScroll: smooth, ...gestures.values(),
    overview: !saved.readerSkipOverview, stripFlow: saved.readerStripMode !== 'chapter', transitions: saved.readerChapterDivider !== false, pauseOnUp: saved.readerAutoPauseOnUp !== false,
    nav: sn.side ? 'side' : 'top',
    navPlace: { edge: (html.dataset.snPos || 'right') as SettingsValues['navPlace']['edge'], along: (html.dataset.snAlign || 'start') as SettingsValues['navPlace']['along'] },
    progress: saved.readerProgressPosition || 'bottom', autoBar: saved.readerAutoBarPosition === 'top' ? 'top' : 'bottom',
    translateDisplay: saved.readerTranslateDisplay === 'text' ? 'text' : 'image',
    study: { original: saved.readerStudyOriginal === 'text' ? 'text' : 'image', display: saved.readerStudyDisplay === 'text' ? 'text' : 'hardcoded_images', srcFont: saved.readerStudySrcFont === 'kiwi' ? 'kiwi' : 'yasashisa', furigana: saved.readerFurigana === 'on' },
    debugLoaded, displaySize: localStorage.getItem('shiori:readerDisplaySize') !== 'false', engineX: true,
    off: { navPlace: !sn.side, studyText: saved.readerStudyOriginal !== 'text' },
  });
  const update = () => { settings.update(values()); syncSide(); };
  const keep = (obj: Record<string, unknown>) => { platform.kv.set(obj); Object.assign(saved, obj); };
  // laid out again (zoom, fit, the window's size): the same point of the page stays on the reading line in the strip
  // (the current engine's _stripLine), the same page elsewhere
  const relaid = (anchor = cur) => {
    const i = S ? rowAt(S, camY) : -1, f = S && anchor === cur ? (camY - S.y[i]) / Math.max(1, rowHeight(S, i)) : null;
    relayout();
    // (the text of the pages shown read at their new size before the render thread draws them at it: drawn first at
    // the old size's places scaled, it moved up to a device px some 50 ms into the zoom, where the current engine's
    // text goes to its new place once)
    if (layers) {
      const rects = new Map<number, Rect>();
      for (const i of last.shown) { const r = boxOf(i, last.y, last.s, last.x); if (r) rects.set(i, r); }
      const sized = layers.size(rects);
      if (sized.length) { worker?.postMessage({ type: 'hold' }); for (const i of sized) dueScene(i); cancelAnimationFrame(sceneRaf); sceneRaf = 0; readScenes(); }
    }
    sendView();
    if (S && f !== null) {
      camY = S.y[i] + f * rowHeight(S, i); sendCam(false, false, true);
      // the document scrolled to the camera in the same task as it is resized (sendCam), not when the render thread
      // tells where it is: the scrollbar's thumb would show the new length at the old place for a frame or two, a
      // jump and back
      shownAt({ y: camY, x: camX, s: spread });
    } else goTo(anchor);
    gestures.sync(); update(); syncZoom();
  };
  // the size the pages show at, as a zoom: fitted, the size the fit gives the current page, as the current engine's
  // _fitAsZoom has it (the strip: a share of its width; single page: of a page min(1280px, the window); double: of
  // half the row's whole width, at most 900px), where a zoom from a fit carries on
  const shownZoom = () => {
    if (fit === 'off') return zoom;
    const base = mode === 'double-strip' ? (roomW(V) - gap) / 2 : isStrip(mode) ? roomW(V) : mode === 'double' ? Math.min(V.vw / 2, 900) : Math.min(1280, V.vw);
    return pageBox(V, dims[cur]).w / base;
  };
  // the zoom shown (the side's %, its − and + and the settings' stepper), as the current engine's _readerZoomScale:
  // unfitted the zoom; fitted to the width its widest; fitted to the height the page's share of the window's width
  const scaleNow = () => (fit === 'off' ? Math.min(isStrip(mode) ? 1 : ZOOM_MAX, zoom)
    : fit === 'width' ? fitMax : Math.max(0.1, Math.min(1, S ? shownZoom() : pageBox(V, dims[cur]).w / Math.max(1, V.vw))));
  const syncZoom = () => {
    const value = $('snZoomValue'), label = `${Math.round(scaleNow() * 100)}%`;
    if (value.textContent !== label) value.textContent = label;
  };
  // Re-pair around the same real page while it stays on screen. Taking
  // each new lead as the next anchor walks backwards on repeated presses.
  let coverAnchor = -1;
  function setCover(on: boolean) {
    cover = on;
    keep({ readerCoverOffset: on });
    if (S?.x) {
      if (coverAnchor < 0 || rowFirst(S, coverAnchor) !== rowFirst(S, cur)) coverAnchor = cur;
      const offset = camY - S.y[coverAnchor];
      relayout();
      cur = rowFirst(S, coverAnchor);
      camY = S.y[cur] + offset;
      sendView(); sendCam(false, true, true);
      shownAt({ y: camY, x: camX, s: spread });
      pageChanged(); gestures.sync(); update();
      return;
    }
    if (mode !== 'double') { update(); return; }
    const card = onCard();
    if (card || !SP[spread]?.includes(coverAnchor)) coverAnchor = cur;
    const anchor = coverAnchor;
    const topOf = () => spreadBoxes(V, SP[spread] || [], dims).boxes.find(b => b.i === anchor)?.y ?? 0;
    const before = topOf();
    relayout();
    spread = spreadOf(SP, anchor) + (card ? 1 : 0);
    cur = lead(spread);
    camY += topOf() - before;
    const over = overAcross() / 2;
    camX = Math.max(-over, Math.min(over, camX));
    sendView(spread);
    sendCam(false, true, true);
    shownAt({ y: camY, x: camX, s: spread });
    pageChanged(); gestures.sync(); update();
  }
  const actions: SettingsActions = {
    close: () => setSettingsOpen(false), byKeys: () => focusByKeys,
    mode: (next) => setMode(next as Mode),
    // (a fit: at its widest, and the strip's zoom back to 100 %; no fit: 100 %, as the current engine's)
    fit: (next) => { fit = next as Fit; if (fit === 'off' || isStrip(mode)) zoom = 1; if (fit !== 'off') fitMax = 1; keep({ readerFitMode: fit, readerPageZoom: zoom, readerFitMaxWidth: fitMax }); relaid(); },
    zoom: (dir) => zoomBy(dir),
    gap: (value) => { gap = value; keep({ readerPageGap: gap }); relaid(); },
    dim: (value) => { dimValue = dimOf(value); keep({ readerDim: dimValue }); worker?.postMessage({ type: 'dim', value: dimValue / 100 }); update(); },
    speed: (value) => { keep({ readerAutoScrollSpeed: value }); update(); },
    pageDirection: (next) => { rtl = next === 'rtl'; keep({ readerPageDirection: next }); relaid(); },
    coverOffset: setCover,
    tapPreview: el => gestures.watch(el),
    tapDemo: dir => gestures.activate(dir),
    tap: (field, value) => { gestures.save(field, value); update(); },
    smoothScroll: (on) => { if (!on) worker?.postMessage({ type: 'swipe', stop: true }); smooth = on; keep({ readerSmoothScroll: on }); update(); },
    overview: (on) => { keep({ readerSkipOverview: !on }); update(); },
    // (a series read a chapter at a time in the strip: the reader's own engine, for now)
    stripFlow: (on) => { keep({ readerStripMode: on ? 'series' : 'chapter' }); if (series && isStrip(mode)) { saveProgress(); flushUrl(); restart(); } else update(); },
    transitions: (on) => { cards = on; keep({ readerChapterDivider: on }); if (series) relaid(); update(); },
    pauseOnUp: (on) => { keep({ readerAutoPauseOnUp: on }); update(); },
    nav: (layout) => { try { localStorage.setItem('shiori-reader-nav', layout); } catch {} sn.layout(layout); relaid(); },
    navPlace: (edge, along) => { try { localStorage.setItem('shiori-reader-nav-place', `${edge}-${along || 'start'}`); } catch {} sn.place(); html.dataset.snPos = edge; if (along) html.dataset.snAlign = along; update(); },
    progress: (edge) => { keep({ readerProgressPosition: edge }); placeBar(edge); relaid(); },
    autoBar: (edge) => { keep({ readerAutoBarPosition: edge }); update(); },
    translateDisplay: (next) => { keep({ readerTranslateDisplay: next }); update(); if (!translated) return; if (inPlace) { display = next === 'text' ? 'text' : 'image'; switchView(); } else restart(); },
    study: (key, value) => {
      const k = { original: 'readerStudyOriginal', display: 'readerStudyDisplay', srcFont: 'readerStudySrcFont', furigana: 'readerFurigana' }[key];
      keep({ [k]: key === 'furigana' ? (value ? 'on' : 'off') : value }); update();
    },
    debugLoaded: (on) => { debugLoaded = on; keep({ readerDebugLoaded: on }); if (!on) segs.forEach((s) => s.classList.remove('debug-loaded')); else showLoaded(lastLoaded); update(); },
    displaySize: (on) => { keep({ readerDisplaySize: on }); update(); },
    engineX: () => {},   // (src/reader-x/pick.ts: the switch changes engine)
  };
  // The keyboard goes back to the button that opened a dialog; a mouse leaves the focus nowhere (as the current
  // engine's setReaderSettingsOpen, setKeybindOpen). Its top-bar button is lit while it is open.
  let focusByKeys = false;
  document.addEventListener('keydown', (e) => { if (e.key === 'Tab') focusByKeys = true; }, { capture: true, signal });
  document.addEventListener('pointerdown', () => { focusByKeys = false; }, { capture: true, signal });
  const giveFocusBack = (host: { contains(el: Element | null): boolean }, side: string, top: string) => {
    const focused = document.activeElement;
    if (focused && host.contains(focused)) { if (focusByKeys) $(sn.side ? side : top)?.focus(); else (focused as HTMLElement).blur(); }
  };
  function setSettingsOpen(open: boolean) {
    if (open === settingsOpen) return;
    if (open) setKeysOpen(false); else giveFocusBack(settings, 'snSettings', 'readerSettingsBtn');
    settingsOpen = open;
    if (open) settings.show(values(), actions); else settings.hide();
  }
  function setKeysOpen(open: boolean) {
    if (open === keysOpen) return;
    if (open) setSettingsOpen(false); else giveFocusBack(keys, 'snKeys', 'keybindBtn');
    $('keybindBtn').classList.toggle('active', open);
    keysOpen = open;
    if (open) keys.show({ close: () => setKeysOpen(false) }); else keys.hide();
  }

  function setMode(next: Mode) {
    if (!['single', 'double', 'strip', 'double-strip'].includes(next)) return;
    const at = cur;
    if (next !== mode) { setAuto(false); modeToast(next); }
    // (a series read a chapter at a time: the strip is the chapter alone, page modes the series: started again)
    const chapterAlone = !!series && saved.readerStripMode === 'chapter';
    if (chapterAlone && next !== mode && isStrip(next) !== isStrip(mode)) { mode = next; keep({ readerMode: mode, ...(!isStrip(mode) ? { readerLastPageMode: mode } : {}) }); saveProgress(); flushUrl(); restart(); return; }
    mode = next;
    keep({ readerMode: mode, ...(!isStrip(mode) ? { readerLastPageMode: mode } : {}) });
    if (isStrip(mode) && zoom > 1) zoom = 1;
    modeToggle.dataset.state = mode;
    for (const [id, m] of [['modeSingle', 'single'], ['modeDouble', 'double'], ['modeStrip', 'strip'], ['modeDoubleStrip', 'double-strip']]) $(id).classList.toggle('active', m === mode);
    spread = -1;
    relaid(at);
    th?.scope();
  }
  function zoomBy(dir: number) {
    const max = isStrip(mode) ? 1 : ZOOM_MAX;
    // zooming turns a fit off, carrying on from the size the fit showed the page at (the current engine's _fitAsZoom)
    // (from a fit not rounded, so the next step lands where the fit's size and a step make; unfitted on 0.01's grid)
    zoom = Math.max(ZOOM_MIN, Math.min(max, fit === 'off' ? Math.round((zoom + dir * ZOOM_STEP) * 100) / 100 : shownZoom() + dir * ZOOM_STEP));
    fit = 'off';
    keep({ readerFitMode: fit, readerPageZoom: zoom });
    relaid();
  }

  // ── Input: as the current engine reads it (reader spec §2, §3, §12) ──
  const overDialog = (el: EventTarget | null) => el instanceof Element && (settings.contains(el) || keys.contains(el));
  const wheelOff = (e: Event) => overDialog(e.target) || propertiesOpen() || feedbackOpen() || keysOpen;
  let lastInteraction = -Infinity;
  function reserveInteraction() {
    const now = performance.now();
    if (now - lastInteraction < 100) return;
    lastInteraction = now;
    worker?.postMessage({ type: 'interaction' });
  }
  window.addEventListener('pointermove', e => {
    if (e.buttons && (e.pointerType === 'pen' || overDialog(e.target) ||
        (e.target instanceof Element && e.target.closest('.study-text, [contenteditable], [role="dialog"]')))) reserveInteraction();
  }, { passive: true, signal });
  // A notch of the wheel in CSS pixels, and how far it travels for a page (finer input, a trackpad, goes
  // CLICK_WHEEL_STEP for one)
  const notchOf = (e: WheelEvent) => {
    let d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (e.deltaMode === 1) d *= 16; else if (e.deltaMode === 2) d *= innerHeight || 800;
    return d;
  };
  const stepOf = (d: number) => {
    const r = devicePixelRatio || 1, notch = Math.abs(d);
    return notch >= CLICK_WHEEL_NOTCH_MIN / r ? Math.min(notch, CLICK_WHEEL_STEP / r) : CLICK_WHEEL_STEP / r;
  };
  // The click-held wheel: with the left button held on the pages, each notch is a page, in every mode (the
  // strip glides to the next page's top, or is there at once with smooth page scrolling off); the click that
  // ends such a run turns nothing.
  let held = false, heldUsed = false, heldAcc = 0, heldPage = 0;
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary || !(e.target instanceof Element)) return;
    heldUsed = false;
    if (e.target.closest('button, a, input, textarea, select, [contenteditable]') || bottombar.contains(e.target) || overDialog(e.target)) return;
    held = true; heldAcc = 0; heldPage = cur;
  }, { capture: true, signal });
  const unhold = () => { held = false; };
  document.addEventListener('pointerup', unhold, { signal });
  document.addEventListener('pointercancel', unhold, { signal });
  window.addEventListener('blur', unhold, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) unhold(); }, { signal });
  let fitAcc = 0;
  window.addEventListener('wheel', (e) => {
    if (!worker || e.ctrlKey || wheelOff(e)) return;   // (Ctrl: the browser's zoom)
    if (performance.now() - e.timeStamp > 40) reserveInteraction();
    // over the thumbnails, theirs (they pan) while they can scroll and aren't dragged; mid-scrub the pages scroll,
    // a sideways (Shift) turn as the page scroll it means, and the scrub carries on from where they went
    const ts = th?.isOpen() ? $('thumbStrip') : null;
    if (ts && (e.target as Element).closest?.('#thumbStrip') && !ts.classList.contains('dragging') && ts.scrollWidth > ts.clientWidth) return;
    if (th?.scrubbing()) {
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      scrollBy(d * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1), false);
      th.scrolledUnder();
      return;
    }
    th?.scrolledUnder();   // (a let-go scrub still easing gives way to the wheel)
    if (held && (e.buttons === 0 || (e.buttons & 1))) {
      const d = notchOf(e);
      if (!d) return;
      e.preventDefault(); heldUsed = true;
      if (Math.sign(d) !== Math.sign(heldAcc)) heldAcc = 0;
      heldAcc += d;
      if (Math.abs(heldAcc) < stepOf(d)) return;
      heldAcc = 0;
      if (S) {
        const next = d > 0 ? rowLast(S, heldPage) + 1 : rowFirst(S, heldPage) - 1;
        heldPage = Math.max(0, Math.min(count - 1, next));
        goTo(heldPage, true, true);
      } else turn(Math.sign(d), false, 0, true);
      return;
    }
    e.preventDefault();
    let dy = e.deltaY, dx = e.deltaX;
    if (e.deltaMode === 1) { dy *= 16; dx *= 16; } else if (e.deltaMode === 2) { dy *= innerHeight; dx *= innerWidth; }
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }   // (Shift: across, as the browser scrolls)
    if (Math.abs(dx) > Math.abs(dy)) { panBy(dx); return; }
    if (!dy) return;
    if (S) { sn.wheel(dy); scrollBy(dy, 'wheel'); return; }
    // single and double page: a page that runs off the screen scrolls, and only that; with the page all on
    // screen each notch turns a page (a spread), down reading on and up going back, whatever the direction
    if (scrollMax() > 0) { sn.wheel(dy); scrollBy(dy, 'wheel'); return; }   // (a turn's wheel shows no top bar)
    if (Math.sign(dy) !== Math.sign(fitAcc)) fitAcc = 0;
    fitAcc += dy;
    if (Math.abs(fitAcc) < stepOf(dy)) return;
    fitAcc = 0;
    turn(dy > 0 ? 1 : -1);
  }, { passive: false, capture: true, signal });

  // W / S / ↑ / ↓: a continuous scroll while held (no key-repeat wait), toward the last one pressed; Shift
  // doubles it. In every mode, turning nothing.
  const scrollKeys: number[] = [];
  let keyRaf = 0, fast = false;
  function keyScroll() {
    const dir = scrollKeys[scrollKeys.length - 1];
    if (!dir || !worker) { keyRaf = 0; return; }
    camY += dir * (fast ? KEY_SCROLL : KEY_SCROLL / 2);
    sendCam();
    keyRaf = requestAnimationFrame(keyScroll);
  }
  function pressScroll(dir: number) {
    const i = scrollKeys.indexOf(dir);
    if (i !== -1) scrollKeys.splice(i, 1);
    scrollKeys.push(dir);
    if (!keyRaf) keyRaf = requestAnimationFrame(keyScroll);
  }
  const releaseScroll = (dir: number) => { const i = scrollKeys.indexOf(dir); if (i !== -1) scrollKeys.splice(i, 1); };
  document.addEventListener('keyup', (e) => {
    fast = e.shiftKey;
    _setStudyTextSelectable(e.ctrlKey);   // (Ctrl held: study text is selectable)
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') releaseScroll(-1);
    if (k === 's' || e.key === 'ArrowDown') releaseScroll(1);
  }, { signal });
  const stopKeys = () => { scrollKeys.length = 0; fast = false; _setStudyTextSelectable(false); };
  window.addEventListener('blur', stopKeys, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopKeys(); }, { signal });

  // (the reader settings have no text to type: their sliders and switches leave the reader's keys working)
  const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) && !settings.contains(el);
  document.addEventListener('keydown', (e) => {
    _setStudyTextSelectable(e.ctrlKey);   // (Ctrl held: study text is selectable)
    // page properties and feedback over the pages: their own keys (I closes properties)
    if (propertiesOpen()) { if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); closePageProperties(); } return; }
    if (feedbackOpen()) return;
    if (e.key === 'Escape') {
      if (settingsOpen) { if (!settings.escape(e)) { e.preventDefault(); setSettingsOpen(false); } }
      else { e.preventDefault(); setKeysOpen(!keysOpen); }   // (with nothing open, Escape shows the keys)
      return;
    }
    if (settingsOpen && settings.ownsKey(e)) return;
    // a control pressed with the pointer lets go of the focus at the next key, so Space reads on rather than pressing
    // it again (the current engine's _dropPointerFocus)
    if (!typing(e.target) && !focusByKeys && !['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) { const el = document.activeElement as HTMLElement | null; if (el && el !== document.body) el.blur(); }
    if (keysOpen) {   // nothing in it scrolls by them: the pages behind stay put (Space on a button still presses it)
      if (e.key === '?') { e.preventDefault(); setKeysOpen(false); }
      else if (e.key === ' ' ? !(e.target as Element)?.closest?.('button') : ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) e.preventDefault();
      return;
    }
    if (!typing(e.target) && e.key.toLowerCase() === 'f') { if (feedbackKey(e)) hoveredFeedback(); return; }   // (Ctrl/Cmd+F: the browser's Find)
    if (typing(e.target) || !worker) return;
    if (e.key === '0' && (e.ctrlKey || e.metaKey) && !e.altKey) {   // the pages' size back: fit width at its widest, or 100 %
      e.preventDefault();
      if (fit !== 'off') { if (isStrip(mode)) actions.fit('width'); else { fitMax = 1; keep({ readerFitMaxWidth: 1 }); relaid(); } }
      else { zoom = 1; keep({ readerPageZoom: 1 }); relaid(); }
      return;
    }
    // (Ctrl/Cmd and + or −: the pages' zoom, not the browser's, as the current engine has it)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.length === 1 && '+=-_'.includes(e.key)) { e.preventDefault(); zoomBy('+='.includes(e.key) ? 1 : -1); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, shift = e.shiftKey;
    fast = shift;
    // ←/A and →/D turn toward their side of the screen (the navigation direction), Space always reads on and
    // Shift+Space goes back; the others with Shift, to the first or last page. In the strip a turn glides.
    const side = k === 'ArrowLeft' || k === 'a' ? 'left' : k === 'ArrowRight' || k === 'd' ? 'right' : null;
    const dir = k === ' ' ? (shift ? -1 : 1) : side ? (gestures.rtl() === (side === 'left') ? 1 : -1) : 0;
    if (dir) {
      e.preventDefault();
      if (shift && k !== ' ') goTo(dir > 0 ? cb + cn - 1 : cb, !!S); else turn(dir, e.repeat);   // (the ends: the chapter's)
      return;
    }
    const act: (() => void) | undefined = ({
      ArrowDown: () => pressScroll(1), s: () => pressScroll(1), ArrowUp: () => pressScroll(-1), w: () => pressScroll(-1),
      PageDown: () => scrollBy(innerHeight * PAGE_KEY, 'wheel'), PageUp: () => scrollBy(-innerHeight * PAGE_KEY, 'wheel'),
      Home: () => goTo(cb), End: () => goTo(cb + cn - 1),
      '[': () => stepChapter(-1), ']': () => stepChapter(1),
      '1': () => setMode('single'), '2': () => setMode('double'), '3': () => setMode('strip'), '4': () => setMode('double-strip'),
      c: () => { if (mode === 'double' || mode === 'double-strip') actions.coverOffset(!cover); },
      '+': () => zoomBy(1), '=': () => zoomBy(1), '-': () => zoomBy(-1), _: () => zoomBy(-1),
      e: () => (shift ? actions.fit('width') : zoomBy(1)), q: () => (shift ? actions.fit('height') : zoomBy(-1)),
      '?': () => setKeysOpen(!keysOpen),
      x: () => sn.toggle(), n: () => sn.toggle(),
    } as Record<string, () => void>)[k];
    if (act) { e.preventDefault(); act(); return; }
    // the views, auto-play, a page's properties, the thumbnails
    if (k === 't') { e.preventDefault(); setView(translated ? 'off' : 'translate'); return; }
    if (k === 'b') { e.preventDefault(); setView(studyOn ? 'off' : 'study'); return; }
    if (k === 'k') { e.preventDefault(); setAuto(!autoRaf); return; }
    if (k === 'i') { e.preventDefault(); openProperties(cur); return; }
    if (k === 'g') { e.preventDefault(); th?.setOpen(!th.isOpen()); }
  }, { signal });

  const canPan = () => !!V && !S && !!SP[spread]?.length && spreadBoxes(V, SP[spread], dims).over > 1;
  const gestures = readerGestures({
    viewport, signal, save: keep, strip: () => isStrip(mode), animate: () => smooth,
    boxes: () => onScreen(lastShown.y, spread).flatMap(i => {
      const r = boxOf(i, lastShown.y, spread);
      return r && r.y + r.h > V.top && r.y < V.vh ? [[r.x, r.w]] : [];
    }),
    pan: canPan, busy: () => !worker || th?.isOpen() || settingsOpen || keysOpen,
    usedWheel: () => heldUsed, toggle: () => sn.toggle(),
    label: (dir: number) => t(dir ? dir > 0 ? 'kb.next' : 'kb.prev' : 'kb.hide_controls'),
    drag: (dir: number, offset: number) => {
      if (dir && (!SP[spread + dir]?.length || onCard())) dir = 0;
      worker?.postMessage({ type: 'swipe', dir, offset, side: dir * (gestures.rtl() ? -1 : 1) });
    },
    turn: (dir: number, offset: number) => {
      if (S) scrollBy(dir * innerHeight * .75, true);
      else turn(dir, false, offset);
    },
  });

  // The progress bar: pressed or dragged, the page under the pointer; pointed at, its number. (It holds the
  // chapter's pages: a place on it is the chapter's, k, page cb + k.)
  const barIdx = (e: PointerEvent) => {
    const r = scrubSegments.getBoundingClientRect();
    const f = vertical() ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    return Math.max(0, Math.min(cn - 1, Math.floor(f * cn)));
  };
  let barHover = false, restTimer = 0;
  // pressed (held until let go: the cursor stays the bar's wherever the drag goes), the page under the pointer
  // (the strip glides to it, as the current engine's does); dragged away from the bar, into the pages, the
  // thumbnails come out of it as far as the drag has gone and take the scrub (thumbs.ts: reader spec §7)
  let press: (BarPress & { idx: number }) | null = null;
  const barPos = (e: PointerEvent) => {
    const r = scrubSegments.getBoundingClientRect();
    return Math.max(0, Math.min(cn, (vertical() ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width) * cn));
  };
  const dragOut = (e: PointerEvent) => {
    const r = bottombar.getBoundingClientRect();
    switch (barAt()) {
      case 'top': return { past: e.clientY - r.bottom, zone: r.height };
      case 'left': return { past: e.clientX - r.right, zone: r.width };
      case 'right': return { past: r.left - e.clientX, zone: r.width };
      default: return { past: r.top - e.clientY, zone: r.height };
    }
  };
  const syncGrown = () => grow(press ? !press.out : barHover);
  function along(e: PointerEvent) {
    const i = barIdx(e);
    setTip(i);
    if (i === press!.idx) return;
    press!.idx = i;
    const g = cb + i;
    if (g !== cur && !(SP[spread] || []).includes(g)) goTo(g, true);
  }
  bottombar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !cn) return;
    e.preventDefault();
    try { bottombar.setPointerCapture(e.pointerId); } catch {}
    clearTimeout(restTimer);
    press = { idx: -1, out: false, opened: false, revealed: false, pos: null, clientX: null, anchor: null };
    syncGrown();
    along(e);
  }, { signal });
  bottombar.addEventListener('pointermove', (e) => {
    if (!press) {
      const i = barIdx(e);
      setTip(i);
      // resting on the bar: the thumbnails a drag out of it would show first are made ahead
      clearTimeout(restTimer); restTimer = window.setTimeout(() => { if (!stopped && !press) { th?.warmAround(cb + i); rest(cb + i); } }, 40);
      return;
    }
    if (!th) { along(e); return; }
    const { past, zone } = dragOut(e);
    if (!press.out && past > (th.isOpen() ? zone : 0)) { th.bar.start(press); setTip(-1); bottombar.classList.add('out'); syncGrown(); }
    else if (press.opened && past <= 0) { th.bar.back(press); bottombar.classList.remove('out'); press.idx = -1; syncGrown(); }
    if (press.opened) th.bar.reveal(press, past);
    if (press.out) th.bar.scrub(press, barPos(e), vertical() ? null : e.clientX); else along(e);
  }, { signal });
  const barUp = (e: PointerEvent) => {
    if (!press) return;
    if (press.out) { th?.bar.end(press); bottombar.classList.remove('out'); }
    press = null;
    // held, the bar heard no pointerleave while the drag was away: is it still over the bar?
    barHover = bottombar.contains(document.elementFromPoint(e.clientX, e.clientY));
    setTip(barHover ? barIdx(e) : -1);
    syncGrown();
  };
  // (wherever it is let go: a press the bar couldn't capture the pointer for ends too, as the current engine's does)
  document.addEventListener('pointerup', barUp, { signal });
  document.addEventListener('pointercancel', barUp, { signal });
  document.addEventListener('selectstart', (e) => { if (press) e.preventDefault(); }, { signal });
  const grow = (on: boolean) => { bottombar.classList.toggle('grown', on); document.body.classList.toggle('bar-grown', on); };
  bottombar.addEventListener('pointerenter', () => { barHover = true; syncGrown(); }, { signal });
  bottombar.addEventListener('pointerleave', () => { barHover = false; clearTimeout(restTimer); if (!press) { setTip(-1); rest(-1); } syncGrown(); }, { signal });
  // The page-number pill (reader spec §6, the current engine's _setBarTip and _glideTip): it rises over the first
  // page pointed at, then glides from page to page (TIP_GLIDE_MS), never more than a page behind, and sinks back.
  const TIP_GLIDE_MS = 40;
  let tip = -1, tipAt = 0, tipTime = 0, tipRaf = 0;
  const placeTip = () => scrubTip.style.setProperty('--tip-at', `${(tipAt + 0.5) / cn * 100}%`);
  function setTip(i: number) {
    if (i === tip) return;
    const from = tip;
    segs[from]?.classList.remove('tip');
    tip = i;
    scrubTip.classList.toggle('show', i >= 0);
    if (i < 0) return;
    segs[i]?.classList.add('tip');
    scrubTip.textContent = formatCount(i + 1);
    if (from < 0) { tipAt = i; placeTip(); }
    else if (!tipRaf) { tipTime = performance.now(); tipRaf = requestAnimationFrame(glideTip); }
  }
  function glideTip(now: number) {
    tipRaf = 0;
    if (tip < 0 || stopped) return;
    const left = (tip - tipAt) * Math.exp(-Math.max(0, now - tipTime) / TIP_GLIDE_MS);
    tipTime = now;
    tipAt = Math.abs(left) < 0.01 ? tip : tip - Math.max(-1, Math.min(1, left));
    placeTip();
    if (tipAt !== tip) tipRaf = requestAnimationFrame(glideTip);
  }

  // The top bar's controls: its own, and those it hands over.
  for (const [id, m] of [['modeSingle', 'single'], ['modeDouble', 'double'], ['modeStrip', 'strip'], ['modeDoubleStrip', 'double-strip']] as const) $(id).addEventListener('click', () => setMode(m), { signal });
  $('readerSettingsBtn').addEventListener('click', () => setSettingsOpen(!settingsOpen), { signal });
  $('keybindBtn').addEventListener('click', () => setKeysOpen(!keysOpen), { signal });
  $('translateSeg').addEventListener('click', () => setView(translated ? 'off' : 'translate'), { signal });
  $('studySeg').addEventListener('click', () => setView(studyOn ? 'off' : 'study'), { signal });
  // the play buttons: a press plays or pauses (single and double page: the current engine's still), a drag sets
  // the speed (reader-speed-drag.js, as the current engine's)
  let speedDragging = false;
  for (const id of ['snAuto', 'autoBtn']) wireSpeedDrag($(id), {
    speed, label: () => speedLabel(speed(), mode), signal,
    set: (v: number, persist: boolean) => { const s = Math.max(20, Math.min(1000, Math.round(v / 10) * 10)); saved.readerAutoScrollSpeed = s; if (persist) keep({ readerAutoScrollSpeed: s }); syncAuto(); update(); },
    toggle: () => setAuto(!autoRaf),
    dragging: (on: boolean) => { speedDragging = on; syncAuto(); },
  });
  $('thumbBtn').addEventListener('click', () => th?.setOpen(!th.isOpen()), { signal });
  // a click on the pages with the thumbnails open closes them, and only that
  viewport.addEventListener('click', (e) => { if (th?.isOpen()) { e.stopPropagation(); e.stopImmediatePropagation(); th.setOpen(false); } }, { capture: true, signal });
  $('snZoomOut').addEventListener('click', () => zoomBy(-1), { signal });
  $('snZoomIn').addEventListener('click', () => zoomBy(1), { signal });
  // ── A page on its own (right-click, I): its menu, properties, translating it; feedback on a balloon (F) ──
  // as the current engine offers them (reader.js _openPageMenu, _openProperties, _openHoveredFeedback)
  function pageAt(x: number, y: number) {
    if (S) {
      const line = camY + y - V.top, i = rowAt(S, line);
      for (let j = i; j <= rowLast(S, i); j++) {
        const left = S.x?.[j] ?? centeredLeft(V, S.w[j]);
        if (x >= left && x < left + S.w[j] && line >= S.y[j] && line < S.y[j] + S.h[j]) return j;
      }
      return -1;
    }
    const b = spreadBoxes(V, SP[spread] || [], dims, camX).boxes.find((r) => x >= r.x && x < r.x + r.w && y >= V.top + r.y - camY && y < V.top + r.y - camY + r.h);
    return b ? b.i : -1;
  }
  const openProperties = (i: number) => { const c = chs[chAt(i)]; openPageProperties({ gid: gidOf(i), pageNum: numOf(i), url: urls[i], number: numOf(i), total: c?.count ?? count, chapter: series && c ? [chLabel(c), c.title].filter(Boolean).join(' · ') : null }); };
  viewport.addEventListener('contextmenu', (e) => {
    if (e.shiftKey) return;   // Shift+right-click: the browser's own menu
    const i = pageAt(e.clientX, e.clientY);
    if (i < 0) return;
    e.preventDefault();
    void pageMenu(i, e.clientX, e.clientY);
  }, { signal });
  async function pageMenu(i: number, x: number, y: number) {
    const [record, busy] = await Promise.all([api.pages.get(gidOf(i), numOf(i), undefined, []).catch(() => null), translating(gidOf(i))]);
    if (stopped) return;
    const own = !!record?.own;
    openPageMenu(x, y, [t('page.menu_title', { n: formatCount(numOf(i)) }), own ? t('page.keeps_own') : ''].filter(Boolean).join(' · '), [
      { label: t('page.translate'), detail: t(busy ? 'page.translate_busy' : 'page.translate_detail'), disabled: busy, onPick: () => translatePage(i) },
      ...(own ? [{ label: t('page.follow'), detail: t('page.follow_detail'), onPick: async () => {
        await platform.rpc({ type: 'FOLLOW_GALLERY_SETTINGS', galleryId: gidOf(i), urls: [urls[i]] }); if (stopped) return;
        pageStatus(t('page.now_follows', { n: formatCount(numOf(i)) }));
      } }] : []),
      { label: t('page.properties'), detail: t('page.properties_detail'), kbd: 'I', onPick: () => openProperties(i) },
      { label: t('page.stats'), detail: t('page.stats_detail'), kbd: 'Y', onPick: toggleStats },
    ]);
  }
  async function translating(g = gidOf(cur)) {
    if (await platform.translateResume.get(g)) return true;
    return (await platform.jobsPending.all()).some((entry: { key: string }) => entry.key === `${g}:translate`);
  }
  let pageJob = -1;   // the page being translated on its own
  async function translatePage(i: number) {
    const resp = await platform.rpc({ type: 'TRANSLATE_PAGES', galleryId: gidOf(i), urls: [urls[i]] }).catch(() => null); if (stopped) return;
    if (resp?.busy) { pageStatus(t('page.busy'), { error: true }); return; }
    if (!resp?.started) { pageStatus(t('page.failed', { n: formatCount(numOf(i)), error: t('page.not_started') }), { error: true }); return; }
    pageJob = i;
    pageStatus(t('page.translating', { n: formatCount(numOf(i)) }), { busy: true });
  }
  // ── Pages still to come (reader spec §5): each shows a spinner where it will be, near the screen, until it is
  // stored; a gallery of no declared length grows as pages past its end come (the current engine's _handlePageStored,
  // _growChapters) ──
  function stored(e: { galleryId: unknown; pageNum: unknown; url: unknown }) {
    const c = chs.find((x) => x.id === String(e.galleryId));
    const n = Number(e.pageNum), url = typeof e.url === 'string' ? e.url : '';
    if (!c || !url || !Number.isSafeInteger(n) || n < 1 || !worker) return;
    if (n > c.count) { if (growing.has(c.id)) { if (!growTo(c, n)) return; } else return; }
    const i = c.start + n - 1;
    if (urls[i]) return;
    urls[i] = url; missing--;
    segs[i - cb]?.classList.add('cached');
    th?.stored(i);
    worker.postMessage({ type: 'present', i });
    placeSpinners();
  }
  // (a chapter grown: the last appends its pages, as a gallery does; one before others starts the engine again on
  // the page being read, the chapters after it moved on: false, its page then read anew)
  function growTo(c: { id: string; start: number; count: number }, to: number): boolean {
    const k = chs.indexOf(c as (typeof chs)[number]);
    if (k < chs.length - 1) { saveProgress(); flushUrl(); restart(); return false; }
    const anchor = cur, off = S ? camY - S.y[anchor] : 0;
    missing += to - c.count;
    count += to - c.count; c.count = to; if (chI === k) cn = to;
    while (urls.length < count) urls.push(undefined as unknown as string);
    while (dims.length < count) dims.push(undefined);
    worker!.postMessage({ type: 'count', count, present: urls.map((u, i) => (u ? i : -1)).filter((i) => i >= 0) });
    relayout(); buildBar();
    if (S) camY = S.y[anchor] + off;
    sendCam(); pageChanged(); th?.scope();
    return true;
  }
  const dropStored = platform.jobs.subscribe((event: any) => { if (event?.type === 'PAGE_STORED') stored(event); });
  // (a total arriving in the gallery's metadata before its pages)
  const dropWatch = api.events.watch((g: string) => {
    for (const c of chs) {
      if (!growing.has(c.id) || (g !== '*' && g !== c.id)) continue;
      api.meta.get(c.id).then((m: any) => { const n = Number(m?.numPages); if (stopped || !(n > 0) || !growing.has(c.id)) return; growing.delete(c.id); if (n > c.count) growTo(c, n); }).catch(() => {});
    }
  });
  signal.addEventListener('abort', () => { dropStored(); dropWatch(); });
  // ── A series' chapters (the current engine's _applyChapterChrome, _buildDividerCard, _showPageDivider) ──
  // the chapter the page being read is in: the top bar's name and title, the tab's, the bar's pages, the thumbnails,
  // the side pill, the gallery told as the one being read
  function syncChapter() {
    const k = chAt(cur), c = chs[k];
    if (k === chI || !c) return;
    chI = k; cb = c.start; cn = c.count; meta = c.meta;
    const shownId = c.meta?.sourceId || c.id;
    $('tbGallery').textContent = `#${shownId}`;
    document.title = `Shiori — #${shownId}`;
    $('tbTitle').textContent = pickTitle(c.meta, navigator.language) || '';
    buildBar();
    th?.scope();
    sn.chapter(series ? { label: chLabel(c), total: seriesTotal, at: scoped ? scoped.at : k, list: (scoped ? scoped.list : chs).map((x) => ({ label: chLabel(x), title: x.title })), owner: series.ownerId } : null);
    api.galleries.reading(c.id).catch(() => {});
  }
  const SVG = (d: string, size = 16, w = 2.5) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const CHD_PREV = SVG('<path d="m15 18-6-6 6-6"/>'), CHD_NEXT = SVG('<path d="m9 18 6-6-6-6"/>');
  const CHD_SERIES = SVG('<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>', 13, 2);
  const CHD_HOME = SVG('<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>', 13, 2);
  // the card at chapter k's end: "End of Ch. N" and its title; but in the strip (compact, which flows on into the
  // next), the chapters before and after, the series and home
  function cardEl(k: number, compact: boolean) {
    const c = chs[k], el = document.createElement('div');
    el.className = 'chd';
    const add = (parent: HTMLElement, tag: string, cls: string, text?: string) => { const x = document.createElement(tag); x.className = cls; if (text !== undefined) x.textContent = text; parent.appendChild(x); return x; };
    add(el, 'div', 'chd-end', t(c.kind === 'volume' ? 'rd.end_of_vol' : 'rd.end_of_ch', { n: c.num }));
    if (c.title) add(el, 'div', 'chd-sub', `(${c.title})`);
    if (compact) return el;
    const nav = add(el, 'div', 'chd-nav');
    for (const d of [-1, 1]) {
      const to = scoped ? scoped.list[scoped.at + d] : chs[k + d], b = add(nav, 'button', d > 0 ? 'chd-adj next' : 'chd-adj') as HTMLButtonElement;
      b.disabled = !to;
      const txt = document.createElement('span'); txt.className = 'chd-adj-txt';
      add(txt, 'span', 'chd-lbl', t(d < 0 ? 'rd.divider_prev' : 'rd.divider_next'));
      add(txt, 'span', 'chd-num', to ? chLabel(to) : '—');
      if (d < 0) b.insertAdjacentHTML('beforeend', CHD_PREV);
      b.appendChild(txt);
      if (d > 0) b.insertAdjacentHTML('beforeend', CHD_NEXT);
      b.addEventListener('click', () => { if (scoped) openChapter(to); else if (to) goTo(to.start, true); });
    }
    const links = add(el, 'div', 'chd-links');
    for (const [act, svg, key, path] of [['series', CHD_SERIES, 'rd.divider_series', `overview?g=${encodeURIComponent(series?.ownerId || '')}`], ['home', CHD_HOME, 'rd.divider_home', '']] as const) {
      const b = add(links, 'button', 'chd-pill');
      b.dataset.act = act;
      b.insertAdjacentHTML('beforeend', svg);
      add(b, 'span', '', t(key));
      b.addEventListener('click', () => { if (act === 'series' && !series?.ownerId) return; flushUrl(); saveProgress(); go(path); });
    }
    return el;
  }
  // the cards: in the strip under each chapter's last page, as the camera is shown, in the room the layout leaves
  // them (View.divider); in single and double page the transition page (the frame's #dividerPage, body.page-divider,
  // as the current engine shows it), held over the room, on its empty spread
  const cardHost = document.createElement('div');
  cardHost.className = 'rx-cards';
  const dividerPage = $('dividerPage');
  signal.addEventListener('abort', () => { cardHost.remove(); dividerPage.replaceChildren(); dividerPage.style.cssText = 'display:none'; document.body.classList.remove('page-divider'); });
  let divH = -1;
  function dividerH() {
    if (divH < 0 && cardHost.isConnected && chs.length) {
      const el = Object.assign(document.createElement('div'), { className: 'chapter-divider rx-divider' });
      el.style.visibility = 'hidden';
      el.appendChild(cardEl(Math.max(0, chs.findIndex((c) => !!c.title)), !scoped));
      cardHost.appendChild(el); divH = el.offsetHeight; el.remove();
    }
    return Math.max(0, divH);
  }
  const placedCards = new Map<number, HTMLElement>();
  let transitionK = -1;
  function placeCards() {
    const k = !S && cards && onCard() ? chAt(cur) : -1;
    if (k !== transitionK) {
      transitionK = k;
      dividerPage.replaceChildren(...(k >= 0 ? [cardEl(k, false)] : []));
      document.body.classList.toggle('page-divider', k >= 0);
    }
    dividerPage.style.cssText = k < 0 ? 'display:none' : `display:flex;position:fixed;left:0;right:0;top:${V.top}px;bottom:${V.bottom}px;min-height:0`;
    const keep = new Set<number>();
    if (S && V.divider) {
      const y = lastShown.y, dpr = devicePixelRatio || 1;
      for (let c = chAt(rowAt(S, y)); c < chs.length; c++) {
        const L = chs[c].start + chs[c].count - 1;
        const sy = V.top + S.y[L] + rowHeight(S, L) + (L < count - 1 ? V.gap : 0) - y;
        if (sy > V.vh) break;
        if (sy + V.divider < 0) continue;
        keep.add(c);
        let el = placedCards.get(c);
        if (!el) { el = Object.assign(document.createElement('div'), { className: 'chapter-divider rx-divider' }); el.appendChild(cardEl(c, !scoped)); cardHost.appendChild(el); placedCards.set(c, el); }
        el.style.cssText = `top:${Math.round(sy * dpr) / dpr}px;height:${V.divider}px`;
      }
    }
    for (const [c, el] of placedCards) if (!keep.has(c)) { el.remove(); placedCards.delete(c); }
  }

  // the spinners: over the pages still to come on screen, as the camera is shown
  const spinHost = document.createElement('div');
  spinHost.className = 'rx-spinners';
  signal.addEventListener('abort', () => spinHost.remove());
  function placeSpinners() {
    const y = lastShown.y, at: Rect[] = [];
    if (S) { for (let i = rowAt(S, y); i < count && S.y[i] < y + room(V); i++) if (!urls[i]) { const b = boxOf(i, y, spread); if (b) at.push(b); } }
    else for (const i of SP[spread] || []) if (!urls[i]) { const b = boxOf(i, camY, spread); if (b) at.push(b); }
    while (spinHost.children.length < at.length) spinHost.appendChild(Object.assign(document.createElement('div'), { className: 'rx-spin' }));
    [...spinHost.children].forEach((el, k) => {
      const b = at[k], css = b ? `left:${b.x + b.w / 2}px;top:${(Math.max(0, b.y) + Math.min(b.y + b.h, innerHeight)) / 2}px` : 'display:none';
      if ((el as HTMLElement).style.cssText !== css) (el as HTMLElement).style.cssText = css;
    });
  }
  // A translation of this gallery (or of a chapter of the series) under way, or finished (a page's, or the whole
  // gallery's): each page shows its translation as it is done, read again in place, never the engine started again
  // (live: those near the page read with none asked whether they have one now, a moment after the job moved on;
  // the render worker shows each as it was until its new picture and its text are both in, refresh).
  const LIVE_NEAR = 12;
  const readPlain = new Set<number>(), liveTimers = new Map<string, number>();
  const ownGid = (g: string) => (series ? chs.some((c) => String(c.id) === g) : g === gid);
  function queueLive(g: string) {
    if (liveTimers.has(g)) return;
    liveTimers.set(g, window.setTimeout(() => { liveTimers.delete(g); void live(g); }, 700));
  }
  async function live(g: string) {
    if (stopped) return;
    if (!translatable) { translatable = true; viewsOf = { gid, translatable, studyable }; syncSide(); }
    const k = series ? chs.findIndex((c) => String(c.id) === g) : 0, c0 = series ? chs[k]?.start ?? 0 : 0, cN = series ? chs[k]?.count ?? 0 : count;
    const list: number[] = [];
    for (let i = Math.max(c0, cur - LIVE_NEAR); i < Math.min(c0 + cN, cur + LIVE_NEAR + 1); i++) if (urls[i] && readPlain.has(i)) list.push(i);
    if (!list.length) return;
    const now = await Promise.all(list.map((i) => api.pages.get(gidOf(i), numOf(i), urls[i], []).catch(() => null)));
    if (stopped) return;
    const records: unknown[] = [];
    const done = list.filter((i, j) => {
      if (!readPlain.has(i) || (now[j]?.translated == null && now[j]?.studyBg == null)) return false;
      const rec = studyRecord(urls[i], now[j]);
      if (rec) records.push(rec);
      return true;
    });
    if (!done.length) return;
    await refreshPages(g, done, records);
  }
  const liveVisible = (url: string) => !stopped && (translated || studyOn) && onScreen(lastShown.y, spread).some((i) => urls[i] === url);
  const liveStudy = liveStudyPages(async (g: string, n: number, url: string, study: unknown, record: any) => {
    const i = (series ? chs.find((c) => String(c.id) === g)?.start ?? -1 : 0) + n - 1;
    if (stopped || urls[i] !== url || numOf(i) !== n || String(gidOf(i)) !== g) return;
    translatable = true;
    await refreshPages(g, [i], study ? [study] : [], record);
  }, (url: string, part: string) => liveVisible(url) ? livePictures(part, studyOn, display) : []);
  async function refreshPages(g: string, done: number[], records: unknown[], record?: any) {
    const versions = new Map<number, number>();
    for (const i of done) {
      readPlain.delete(i);
      revisions.set(i, (revisions.get(i) || 0) + 1);
      versions.set(i, revisions.get(i)!);
      if (picOf() !== 'o') readingP.delete(i);
    }
    forgetStudy(done.map((i) => urls[i]));
    if (studyLists?.has(g)) {
      const changed = new Set(done.map((i) => urls[i]));
      studyLists.set(g, [...(studyLists.get(g) || []).filter((s) => !changed.has(s.url)), ...records]);
    }
    try { await loadStudyRecords([g], new Map([[g, records]])); } catch {}
    if (stopped) return;
    done = done.filter((i) => versions.get(i) === revisions.get(i));
    if (!done.length) return;
    if (done.some((i) => studyFor(urls[i])?.bubbles?.length)) studyable = true;
    viewsOf = { gid, translatable, studyable };
    syncSide();
    // what changes on screen: the picture in the translation view (its original until now), the text where the view
    // lays one and the page's layer is built (those near); the views left keep none of these pages
    const texted = new Set(layers ? layers.refresh(done) : []);
    for (const i of done) {
      textured.delete(i);
      for (const key of ['tr-text', 'tr-image', 'study']) sentScene.delete(`${key}:${i}`);
      if (firstBlob?.i === i) firstBlob = null;
    }
    let blob: Blob | null = null;
    if (record && liveVisible(urls[done[0]])) {
      const i = done[0];
      if (textOn) notePictures(urls[i], layerPictures(i, record));
      const src = translated ? pageSource(record, true, display) : studyClean() && record.studyBg;
      if (src instanceof Blob) {
        blob = src;
        want = want.filter((k) => k !== i);
        if (statsOpen()) readLog.push([performance.now(), blob.size]);
      }
    }
    worker?.postMessage({ type: 'refresh', list: done.map((i) => ({ i, pic: picOf() !== 'o', text: textOn && texted.has(i), blob })) });
    if (layers) textNear(true);
  }
  const dropJobs = platform.jobs.subscribe((event: any) => {
    if (event?.type === 'TRANSLATION_STORED' && ownGid(String(event.gid))) {
      const g = String(event.gid), start = series ? chs.find((c) => String(c.id) === g)!.start : 0;
      void liveStudy(g, event.pageNum, urls[start + event.pageNum - 1], event.job, event.part);
      return;
    }
    if (event?.kind !== 'translate' || !ownGid(String(event.gid))) return;
    if (event.status === 'started' || event.status === 'progress') { queueLive(String(event.gid)); return; }
    if (event.status === 'done' || (pageJob < 0 && (event.status === 'error' || event.status === 'cancelled'))) void live(String(event.gid));
    const n = pageJob + 1;
    if (event.status === 'done') { if (pageJob >= 0) pageStatus(t('page.done', { n: formatCount(n) })); }
    else if (event.status === 'error' && pageJob >= 0) pageStatus(t('page.failed', { n: formatCount(n), error: event.errorKey ? t(event.errorKey) : event.error || '' }), { error: true });
    else if (event.status === 'cancelled' && pageJob >= 0) pageStatus(t('page.cancelled', { n: formatCount(n) }));
    else return;
    pageJob = -1;
  });
  let pointer: { x: number; y: number } | null = null;
  window.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true, signal });
  function hoveredFeedback() {
    if (!studyOn || !pointer) return;
    const hit = feedbackTarget(document.elementFromPoint(pointer.x, pointer.y));
    if (!hit) return;
    const i = Number(hit.wrap.dataset.feedbackPage) - 1, study = studyFor(urls[i]);
    if (!study?.bubbles[hit.index]) return;
    _setStudyTextSelectable(false);
    openFeedback({ pageUrl: urls[i], page: { gid, pageNum: i + 1, url: urls[i] }, study, index: hit.index, wrap: hit.wrap,
      context: { pageNumber: i + 1, pageWidth: study.page?.w || dims[i]?.w, readerMode: mode, view: 'study', study: studyPrefs(), surface: hit.surface, zoom, fit, direction: gestures.direction() } });
  }

  // The window resized: the same page stays.
  let resizeQueued = false;
  function scheduleResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; if (stopped || !worker) return; relaid(); syncDense(); });
  }
  window.addEventListener('resize', scheduleResize, { signal });
  window.addEventListener('shiori-scrollbar-change', scheduleResize, { signal });

  // ── Auto-scroll (K, its buttons): the strip moves on by itself at the speed set (Reader settings), as the current
  // engine's (_autoScrollFrame): it stops at the end, on the wheel turned up (where Reader settings says so), on
  // leaving the strip, and waits while the keys list is open. Single and double page, as the current engine's
  // _autoPagesFrame: the pages on screen get their time (autoPageSeconds), a bar along the edge fills as it runs out
  // and they turn when it's up; a page taller than the window scrolls from its top to its bottom, reaching it
  // AUTO_HOLD_S before the turn (a short time: in half of it), and holds there; turned back by hand, it stops.
  // (a series: it never runs into another chapter, the one it started in: autoCh)
  let autoRaf = 0, autoAt = 0, autoShown = 0, autoSpread = -1, autoStarted = false, autoCh = -1;
  const AUTO_HOLD_S = 1;
  const autoBar = document.createElement('div');
  autoBar.className = 'auto-bar';
  autoBar.innerHTML = '<span class="auto-bar-fill"></span>';
  const autoFill = autoBar.firstElementChild as HTMLElement;
  document.body.appendChild(autoBar);
  // back to the strip's top, gliding (the go-to-top buttons); auto-play pauses, where it pauses going up
  function backToTop() {
    if (!S) return;
    if (autoRaf && saved.readerAutoPauseOnUp !== false) setAuto(false);
    camY = 0; sendCam(true);
  }
  $('scrollTopBtn').addEventListener('click', backToTop, { signal });
  function setAuto(on: boolean) {
    if (on === !!autoRaf) return;
    cancelAnimationFrame(autoRaf); autoRaf = 0; autoAt = 0;
    // (stopped: the strip stays where it is shown, not where its last move, still drawn a moment behind, was going)
    if (!on && S && !html.classList.contains('reader-strip-gliding') && lastShown.y < camY) { camY = lastShown.y; sendCam(false); }
    if (on) { autoSpread = -1; autoStarted = true; autoCh = chI; autoRaf = requestAnimationFrame(autoFrame); }
    else autoBar.classList.remove('show');
    syncAuto();
  }
  function autoFrame(now: number) {
    autoRaf = 0;
    if (stopped) return;
    const dt = autoAt ? Math.min(100, Math.max(0, now - autoAt)) : 1000 / 60;
    autoAt = now;
    if (chI !== autoCh) { autoBar.classList.remove('show'); syncAuto(); return; }   // another chapter: it stops
    if (!keysOpen && !document.hidden && !propertiesOpen() && !feedbackOpen()) {
      const max = scrollMax();
      if (S) {
        autoBar.classList.remove('show');
        if (camY >= max - 1) { syncAuto(); return; }   // the end: it stops
        // (a glide under way, back to the top or to a page: it reads on from where the glide lands)
        if (!html.classList.contains('reader-strip-gliding')) { camY = Math.min(max, camY + speed() * dt / 1000); sendCam(false); }
      } else if (!autoPages(dt, max)) { autoBar.classList.remove('show'); syncAuto(); return; }
      autoStarted = false;
    }
    autoRaf = requestAnimationFrame(autoFrame);
  }
  function autoPages(dt: number, max: number) {
    if (autoSpread >= 0 && spread < autoSpread && saved.readerAutoPauseOnUp !== false) return false;   // turned back
    const time = autoPageSeconds(speed(), mode), scrollFor = Math.max(time - AUTO_HOLD_S, time / 2);
    if (spread !== autoSpread) {
      autoSpread = spread;
      // started partway down a tall page, its time as far along as the page
      autoShown = autoStarted && max > 1 ? Math.max(0, Math.min(1, camY / max)) * scrollFor : 0;
    } else autoShown += dt / 1000;
    if (autoShown >= time) {
      if (spread >= SP.length - 1 || !SP[spread + 1].length || chAt(lead(spread + 1)) !== chI) return false;   // the end, or its chapter's
      turn(1); return true;
    }
    autoBar.dataset.at = saved.readerAutoBarPosition === 'top' ? 'top' : 'bottom';
    autoBar.classList.toggle('rtl', gestures.rtl());
    autoFill.style.transform = `scaleX(${autoShown / time})`;
    autoBar.classList.add('show');
    if (max > 1) {
      const left = scrollFor - autoShown;
      const y = left > 0 ? Math.min(max, camY + (max - camY) * Math.min(1, dt / 1000 / left)) : max;
      if (Math.abs(y - camY) >= 1 / (devicePixelRatio || 1) / 4) { camY = y; sendCam(false); }
    }
    return true;
  }
  function syncAuto() {
    const on = !!autoRaf, label = t(on ? 'rd.tip_autoscroll_stop' : 'rd.tip_autoscroll');
    const tip = `${label} · ${speedLabel(speed(), mode)}\n${t('rd.tip_autoscroll_drag')}`;
    for (const [b, svg] of [[$('snAuto'), on ? SN_PAUSE : SN_PLAY], [$('autoBtn'), on ? TB_PAUSE : TB_PLAY]] as const) {
      b.innerHTML = svg; b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(on));
      if (speedDragging) delete b.dataset.tip; else b.dataset.tip = tip;   // (the speed readout speaks for it while dragged)
    }
    $('snAuto').classList.toggle('is-on', on); $('autoBtn').classList.toggle('active', on);
  }
  window.addEventListener('wheel', (e) => { if (autoRaf && saved.readerAutoPauseOnUp !== false && e.deltaY < 0 && !e.ctrlKey && !overDialog(e.target)) setAuto(false); }, { capture: true, passive: true, signal });

  // ── Text over the pages (layers.ts): a translation or study mode ──
  let layers: ReturnType<typeof textLayers> | null = null;
  const layerHost = document.createElement('div');
  layerHost.className = 'rx-layers';
  layerHost.style.cssText = 'position:fixed;inset:0;z-index:1;overflow:hidden;pointer-events:none';
  // (a study balloon's shape under the pointer: drawn by the render thread under the page's text, as the reader's own
  // engine draws it under its text (reader.css .bubble-shape); the layer's own, over the drawn text, unseen)
  let hoverKey = '';
  function syncHover() {
    const box = layerHost.querySelector('.bubble-box.shaped:hover'), poly = box?.querySelector('.bubble-shape-line');
    let i = -1;
    if (poly) for (const [k, w] of layers?.wraps() || []) if (w.contains(box)) { i = k; break; }
    const pts = i >= 0 ? (poly!.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number) : [];
    const key = i >= 0 && pts.length >= 6 && pts.every(Number.isFinite) ? `${i}:${pts}` : '';
    if (key === hoverKey) return;
    hoverKey = key;
    worker?.postMessage({ type: 'hover', hover: key ? { i, pts, col: accentOf(poly!) } : null });
  }
  function accentOf(el: Element) {
    return [...rgb(getComputedStyle(el).getPropertyValue('--primary').trim()), 1];
  }
  for (const ev of ['pointerover', 'pointerout']) layerHost.addEventListener(ev, () => queueMicrotask(syncHover), { signal });
  type Rect = { x: number; y: number; w: number; h: number };
  // where page i is drawn with the camera at y (and spread s): as the render worker places it (onScreen)
  function boxOf(i: number, y: number, s: number, pan = camX): Rect | null {
    if (S) return S.h[i] ? { x: S.x?.[i] ?? centeredLeft(V, S.w[i]), y: V.top + S.y[i] - y, w: S.w[i], h: S.h[i] } : null;
    const b = SP[s] && spreadBoxes(V, SP[s], dims, pan).boxes.find((x) => x.i === i);
    return b ? { x: b.x, y: V.top + b.y - y, w: b.w, h: b.h } : null;
  }
  let last: { y: number; x: number; s: number; shown: number[]; drawn: number[] } = { y: 0, x: 0, s: 0, shown: [], drawn: [] };
  function nearPages(shownNow: number[]) {
    const out = new Set<number>();
    const around = (i: number) => { for (let k = i - NEAR; k <= i + NEAR; k++) if (k >= 0 && k < count) out.add(k); };
    for (const i of shownNow) around(i);
    if (S) around(cur); else for (let k = spread - 1; k <= spread + 1; k++) for (const i of SP[k] || []) around(i);
    return [...out];
  }
  function startLayers(o: any) {
    viewport.appendChild(layerHost);
    layers = textLayers({
      host: layerHost, gids: series ? chs.map((c) => c.id) : [gid], urls, view: { study: studyOn, display }, mode: () => mode, srcMeta: (i) => (series ? chs[chAt(i)]?.meta : meta), prefs: saved,
      pageW: (i) => dims[i]?.w || 0, box: (i) => boxOf(i, 0, S ? 0 : spreadOf(SP, i)),
      tell: (need, ready) => worker?.postMessage({ type: 'text', need, ready }), again: () => textNear(true), moving: () => !!textDir,
      built: (i: number) => { builtAt.set(i, performance.now()); if (probing) stage(i, 0); dueScene(i); },
      // (they come with its file; read here where it brought none: a view switched in place whose picture was kept,
      // or study pictures let go on leaving study mode)
      // (a translation's text over its clean page shows none: noted at once, no read. Read for each page, the clean
      // pages of a whole gallery came over the desktop library's link as its text was read ahead, 75 MB, the pages'
      // own reads behind them)
      pictures: (i: number) => (async () => {
        try {
          // A font-only layer uses the page's geometry and metadata. Start
          // its layout while the clean background is still being read.
          const none = layerPictures(i, null);
          if (none) { notePictures(urls[i], none); return; }
          const rev = revisions.get(i), key = keyOf();
          await readingP.get(i);
          if (stopped || rev !== revisions.get(i) || key !== keyOf() || !picturesMissing(urls[i], !studyOn || studyPrefs().display !== 'text')) return;
          const rec = await api.pages.get(gidOf(i), numOf(i), urls[i], studyOn ? studyPictures() : fieldsFor(i).filter((f) => f !== 'blob' && f !== 'translated'));
          if (rec && !stopped && rev === revisions.get(i) && key === keyOf()) notePictures(urls[i], rec);
        } catch {}
      })(),
    });
    layers.load(o.study || null);
    if (o.study) studyLists = o.study;
  }
  // The layers are built for the pages near, as those change (never a frame's task), read for their text
  // (readScenes), and placed for the pointer only at rest.
  let nearKey = '', placeTimer = 0, placed = false, inPlace = false, studyLists: Map<string, any[]> | null = null;
  function onScreen(y: number, s: number) {
    if (!S) return SP[s] || [];
    const out: number[] = [];
    for (let i = Math.max(0, rowAt(S, y - V.top)); i < count && S.y[i] < y - V.top + V.vh; i++) out.push(i);
    return out;
  }
  // Which pages' text is built, and when (reader spec §3: a page with text shows only with its text, at any speed;
  // the render worker holds it grey until then). A layer is 50-80 ms of the main thread for a page of translated text,
  // so one is built a frame. Moving: the pages ahead whose text can be in before they leave the screen, nearest first:
  // the j-th build in line is in after j builds (each its measured cost, layers.ts buildMs) and the text's own latency (textLat, measured from
  // a layer built to its text held by the render thread); a page the camera passes before then is not built (it
  // shows grey, counted). At rest: those on screen (built again for the pointer), then TEXT_AHEAD ahead in the way last
  // read and NEAR behind. A text once in stays in the render thread (some KB a page) when its DOM goes: a page passed
  // and come back to is not built again.
  const textured = new Set<number>();   // the pages whose text the render thread holds (its 'texted')
  // (idleText: the page read ahead in idle time, since when; those whose text didn't come in IDLE_GIVE_UP ms, not again)
  const IDLE_AHEAD = 200, IDLE_LINE = 4, IDLE_GIVE_UP = 3000, idleBuild = new Map<number, number>(), idleSkip = new Set<number>();
  let idleDue = false, idleTimer = 0;
  signal.addEventListener('abort', () => clearTimeout(idleTimer));
  const builtAt = new Map<number, number>();
  // (probing: each page's text on its way, ms: built, read and sent, -, held by the render thread)
  const stages: [number, number[]][] = [], stageOf = new Map<number, number[]>(), drawMs: number[][] = [];
  const stage = (i: number, k: number) => { if (k === 0) { const s = [performance.now(), 0, 0, 0]; stageOf.set(i, s); stages.push([i, s]); } else { const s = stageOf.get(i); if (s && !s[k]) s[k] = performance.now(); } };
  const retaken = new Map<number, number>();   // (at most once a second a page: retake)
  const TEXT_MIN_SHOW = 50, TEXT_IN_LINE = 6, TEXT_HORIZON_MS = 1500, TEXT_AHEAD = 6;
  let textLat = 150, textRate = 0, textDir = 0, readDir = 1;
  let picsDue: number[] = [];   // (moving: the pages whose pictures the render thread has on their way, nearest first)
  const edgeOf = (list: number[], dir: number) => (dir > 0 ? Math.max(...list) : Math.min(...list));
  // when page i comes on screen and leaves it, in ms from now, the camera moving `textRate` pages a second
  function textWindow(i: number) {
    const r = Math.max(0.01, Math.abs(textRate));
    if (S) {
      const pxs = r * (S.total / Math.max(1, count)), y = last.y - V.top;
      const into = textDir > 0 ? S.y[i] - (y + V.vh) : y - (S.y[i] + S.h[i]);
      const out = textDir > 0 ? S.y[i] + S.h[i] - y : y + V.vh - S.y[i];
      return { arrive: Math.max(0, into) / pxs * 1000, leave: out / pxs * 1000 };
    }
    const k = Math.abs(spreadOf(SP, i) - last.s);
    return { arrive: k / r * 1000, leave: (k + 1) / r * 1000 };
  }
  // (keep: the layers kept built besides those to build: NEAR around those on screen, for the pointer at rest and the
  // next turn; a layer let go keeps its text in the render thread. want: those on screen, then the pages ahead (and NEAR
  // behind at rest), held or not)
  function textPages(shownNow: number[]): { build: number[]; keep: number[]; want: number[] } {
    const keep = nearPages(shownNow);
    if (!shownNow.length) return { build: keep, keep, want: keep };
    const open = (i: number) => !textured.has(i);
    const inBook = (i: number) => i >= 0 && i < count;
    const fits = shownNow.length + TEXT_AHEAD;
    const want = [...shownNow];
    if (!textDir) {
      const behind: number[] = [];
      for (let k = 1; k <= NEAR; k++) { const i = edgeOf(shownNow, -readDir) - k * readDir; if (inBook(i)) behind.push(i); }
      for (let k = 1; want.length < fits - behind.length && inBook(edgeOf(shownNow, readDir) + k * readDir); k++) want.push(edgeOf(shownNow, readDir) + k * readDir);
      want.push(...behind.slice(0, Math.max(0, fits - want.length)));
      // (and those on screen whose layer isn't built, their text held: built for the pointer; and the one read ahead in
      // idle time, kept till its text is in)
      const wraps = layers?.wraps() || new Map();
      return { build: [...want.filter((i) => open(i) || (shownNow.includes(i) && !wraps.has(i))), ...idleBuild.keys()], keep: [...keep, ...idleBuild.keys()], want };
    }
    for (let k = 1; want.length < fits && inBook(edgeOf(shownNow, textDir) + k * textDir); k++) want.push(edgeOf(shownNow, textDir) + k * textDir);
    // (and on past them, the pages coming within TEXT_HORIZON_MS: fast, those within reach pass before their text
    // can be in (35k px/s, the strip: none was built), so the text is built for pages further on, in before their
    // picture is (a page's text waits for it in the render thread))
    // (the pages whose pictures are on their way first: a page shows only with both, and fast, those are a few in many)
    const cands = [...new Set([...shownNow].sort((a, b) => (a - b) * textDir).concat(picsDue, want.slice(shownNow.length)))];
    const wraps = layers?.wraps() || new Map(), buildMs = Math.max(layers?.buildMs() ?? 20, 1000 / 60 / 4);
    // Laying out dense vertical text can take a whole refresh. When
    // turning faster than we can build, don't spend input time on pages
    // a second away. Still follow pictures already in the decoder queue.
    const horizon = Math.abs(textRate) * buildMs > 400
      ? Math.min(TEXT_HORIZON_MS, Math.max(180, textLat + TEXT_MIN_SHOW + 3 * buildMs))
      : TEXT_HORIZON_MS;
    for (let i = edgeOf(want, textDir) + textDir; inBook(i) && textWindow(i).arrive <= horizon; i += textDir) cands.push(i);
    const build: number[] = [];
    let j = 0;
    for (const i of cands) {
      if (j >= TEXT_IN_LINE) break;
      if (!open(i)) continue;
      const take = wraps.has(i) || j * buildMs + textLat <= textWindow(i).leave - TEXT_MIN_SHOW;   // (in line: kept till its text is in)
      if (!take) continue;
      build.push(i); j++;
      if (!want.includes(i)) want.push(i);   // (its text kept by the render worker till its picture comes)
    }
    return { build, keep, want };
  }
  function textNear(force = false) {
    if (!layers) return;
    const { build, keep, want } = textPages([...new Set([...onScreen(last.y, last.s), ...last.drawn])]);
    const key = `${build.join(',')}|${keep.join(',')}|${want.join(',')}`;
    retake(build);
    if (!force && key === nearKey) return;
    nearKey = key;
    // (the pages shown first: a layer sized again is one a frame)
    const shownRects = new Map<number, Rect>();
    for (const i of last.shown) { const r = boxOf(i, last.y, last.s, last.x); if (r) shownRects.set(i, r); }
    layers.frame(shownRects, build, keep);
    if (placed) placeAtRest();   // (at rest: those built now placed too)
  }
  // A page to build whose layer is built but whose text the render thread doesn't hold (read before its faces or its
  // scale were in, or the read let go as nothing changed): read again, at most once a second a page
  let retakeTimer = 0;
  signal.addEventListener('abort', () => clearTimeout(retakeTimer));
  function retake(build: number[]) {
    const now = performance.now(), wraps = layers?.wraps();
    let later = false;
    for (const i of build) {
      if (!wraps?.get(i) || textured.has(i)) continue;
      if (now - (retaken.get(i) ?? builtAt.get(i) ?? -1e9) < 1000) { later = true; continue; }
      retaken.set(i, now); sentScene.delete(`${keyOf()}:${i}`); dueScene(i);
    }
    // (at rest nothing else comes to look again)
    if (later && !retakeTimer) retakeTimer = window.setTimeout(() => { retakeTimer = 0; if (!stopped) textNear(true); }, 1000);
  }
  // the pages whose text the render thread holds, told as that changes: the latency of each newly in measured
  function texted(list: string) {
    const now = performance.now(), next = new Set(list ? list.split(',').map(Number) : []);
    if (probing) textLog.push([now, cur, list]);
    if (probing) for (const i of next) if (!textured.has(i)) stage(i, 3);
    for (const i of next) if (!textured.has(i) && builtAt.has(i)) { textLat = textLat * 0.8 + (now - builtAt.get(i)!) * 0.2; builtAt.delete(i); }
    // (a text let go while its layer is still built and it is to be built: taken again; those only kept near are not,
    // as the budget let them go)
    textured.clear(); for (const i of next) textured.add(i);
    for (const i of idleBuild.keys()) if (textured.has(i)) idleBuild.delete(i);
    textNear();
    idleText();
  }
  // At rest, from the gallery's opening, the text of the pages further on read ahead as background tasks, a few
  // layers on their way at a time (built a frame's share at a time, layers.ts), each one's DOM let go once its text
  // is in: the main thread builds and reads some 60-90 pages of heavy text a second at most, and a fast spin passes
  // 130-300 (in page modes a page is on screen for less than a frame, so its text must be in before it comes); read
  // only as they came, single page painted 53 a second with text, 136 without. IDLE_AHEAD pages on in the way last
  // read, and a third as many behind, nearest first; a text once in stays in the render thread (some KB a page).
  // (Background tasks, not idle callbacks: in page modes the browser gave the page no idle period for seconds)
  const background = (f: () => void) => {
    const s = (globalThis as any).scheduler;
    if (s?.postTask) s.postTask(f, { priority: 'background', signal }).catch(() => {}); else setTimeout(f, 0);
  };
  function idleText() {
    if (idleDue || stopped || !layers) return;
    idleDue = true;
    background(() => {
      idleDue = false;
      if (stopped || !layers) return;
      let changed = false;
      for (const [i, t] of idleBuild) if (performance.now() - t > IDLE_GIVE_UP) { idleBuild.delete(i); idleSkip.add(i); changed = true; }
      // (moving: again at rest; the line full: again as its texts come (texted), or give up on them)
      // Let incoming pictures through between speculative layouts. The
      // visible pages and their immediate neighbours use textPages above.
      const limit = reading.size ? 1 : IDLE_LINE;
      if (!textDir && idleBuild.size < limit) {
        const wraps = layers.wraps(), from = last.shown.length ? last.shown : [cur];
        const ahead = edgeOf(from, readDir), behind = edgeOf(from, -readDir);
        const open = (i: number) => i >= 0 && i < count && !textured.has(i) && !wraps.has(i) && !idleBuild.has(i) && !idleSkip.has(i) && layers!.needs(i);
        // (nearest first, either way: after a zoom, every text held is read again at the new size, those nearest the
        // page shown first whichever way the reader goes on)
        // Prepare the immediate return first, then three forward pages
        // for each page behind. A turn can use those scenes in reverse too.
        const enqueue = (i: number) => {
          if (idleBuild.size < limit && open(i)) { idleBuild.set(i, performance.now()); changed = true; }
        };
        for (let k = 1; k <= IDLE_AHEAD && idleBuild.size < limit; k++) {
          enqueue(ahead + k * readDir);
          if (k % 3 === 0) enqueue(behind - k / 3 * readDir);
        }
      }
      if (changed) textNear(true);
      clearTimeout(idleTimer);
      if (idleBuild.size) idleTimer = window.setTimeout(idleText, IDLE_GIVE_UP);
    });
  }
  let sliding = false;
  function textAt(m: { y: number; x: number; s: number; ss?: number; sliding?: boolean; v?: number; pics?: number[] }) {
    textDir = Math.sign(S ? m.y - last.y : m.s - last.s) || textDir;
    if (textDir) readDir = textDir;
    textRate = m.v || 0;
    picsDue = m.pics || [];
    // (drawn: the spread still drawn while the one turned to isn't ready, whose text stays)
    last = { y: m.y, x: m.x || 0, s: m.s, shown: onScreen(m.y, m.s), drawn: m.ss != null && m.ss !== m.s ? onScreen(m.y, m.ss) : [] };
    // (where the pages are is followed with no text shown too: a view switched to builds its text from there, where it
    // built it from the gallery's start, the pages around the one read last)
    if (!layers) return;
    textNear();
    if (placed) { placed = false; layers?.place(null); }
    clearTimeout(placeTimer);
    // During a drag the canvas moves independently of the scroll position.
    // Keep the invisible selection and reveal targets away until it settles.
    if (!m.sliding) {
      if (sliding) placeAtRest();
      else placeTimer = window.setTimeout(placeAtRest, 120);
    }
    sliding = !!m.sliding;
  }
  function placeAtRest() {
    if (!layers || stopped) return;
    if (textDir) { textDir = 0; textRate = 0; textNear(); }   // (at rest: those on screen, then ahead)
    idleText();
    const rects = new Map<number, Rect>();
    for (const i of last.shown) { const r = boxOf(i, last.y, last.s, last.x); if (r) rects.set(i, r); }
    layers.place(rects); placed = true;
  }
  // ── The text's scenes (text-scene.ts): each layer built is read once it has its scale and its faces, and again
  // when it changes (a balloon revealed, a face come in, a new size), a few ms a frame; sent to the render thread,
  // which draws it, its faces to the glyph worker (and to the render thread, where it draws from them) ──
  const sceneDue = new Map<number, number>();   // (page → tries: one not ready is tried again each frame, some 2 s)
  const sentScene = new Map<string, number>();   // (view:page → the last sent's hash: a scene read the same isn't sent again)
  const facesSent = new Set<string>();
  const measured = sceneReader();
  let sceneRaf = 0, glyphWorker: Worker | null = null, gpuMaxDim = 8192, sceneReads = 0;   // (sceneReads: layers read, for the tests)
  const SCENE_MS = 6, SCENE_TRIES = 120;
  function dueScene(i: number) { sceneDue.set(i, 0); if (!sceneRaf && !stopped) sceneRaf = requestAnimationFrame(readScenes); }
  function readScenes() {
    sceneRaf = 0;
    if (!layers || stopped) return;
    const t0 = performance.now(), wraps = layers.wraps();
    // (nor while a face is coming in: read in the fallback, its text changed face a few frames later)
    if (document.fonts?.status !== 'loading') for (const [i, tries] of sceneDue) {
      if (performance.now() - t0 > SCENE_MS) break;
      const w = wraps.get(i);
      if (!w) { sceneDue.delete(i); continue; }
      const sc = measured.read(w, !textDir && last.shown.includes(i));
      if (!sc) { if (tries >= SCENE_TRIES) sceneDue.delete(i); else sceneDue.set(i, tries + 1); continue; }
      sceneDue.delete(i); sceneReads++;
      let h = 2166136261;   // (FNV-1a over its glyphs and keys)
      const u = new Uint32Array(sc.g.buffer);
      for (let k = 0; k < u.length; k++) h = Math.imul(h ^ u[k], 16777619);
      for (const k of sc.keys) for (let c = 0; c < k.length; c++) h = Math.imul(h ^ k.charCodeAt(c), 16777619);
      for (const v of sc.cards ? new Uint32Array(sc.cards.buffer) : []) h = Math.imul(h ^ v, 16777619);
      for (const v of sc.b || []) h = Math.imul(h ^ v, 16777619);
      for (const p of sc.pics || []) for (const c of `${p.url} ${p.r.join(' ')}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
      const id = `${keyOf()}:${i}`;
      if (sentScene.get(id) === h) continue;
      sentScene.set(id, h);
      const fresh = new Set<string>();
      for (const k of sc.keys) for (const f of familiesOf(k.slice(0, k.indexOf('\u0001')))) if (!facesSent.has(f)) { facesSent.add(f); fresh.add(f); }
      if (fresh.size) { const faces = faceSources(fresh); if (faces.length) worker?.postMessage({ type: 'faces', faces }); }   // (the render thread tells the glyph worker, in order with its asks)
      worker?.postMessage({ type: 'scene', i, key: keyOf(), keys: sc.keys, g: sc.g, b: sc.b, pics: sc.pics, cards: sc.cards, w: sc.w }, [sc.g.buffer, ...(sc.cards ? [sc.cards.buffer] : [])]);
      if (probing) stage(i, 1);
    }
    if (sceneDue.size) sceneRaf = requestAnimationFrame(readScenes);
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(sceneRaf));
  // (what changes a layer: its DOM, a balloon revealed or a picture of it in; not its wrap placed or unplaced)
  new MutationObserver((list) => {
    if (!layers) return;
    for (const r of list) {
      const w = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest('.page-wrap') as HTMLElement | null;
      if (!w || (r.target === w && r.type === 'attributes')) continue;
      const el = r.target instanceof Element ? r.target : r.target.parentElement;
      if (el) measured.changed(w, el);
      const i = layers.pageOf(w);
      if (i >= 0 && !sceneDue.has(i)) dueScene(i);
    }
  }).observe(layerHost, { subtree: true, childList: true, attributes: true, characterData: true });
  document.fonts?.addEventListener?.('loadingdone', () => {
    measured.clear();
    if (layers) for (const i of layers.wraps().keys()) dueScene(i);
  }, { signal } as AddEventListenerOptions);
  // Translate (T, its buttons) and study mode (B): the engine started again in the view
  function setView(target: 'off' | 'translate' | 'study') {
    if (opened && target === 'translate' && !translatable) target = 'off';
    if (opened && target === 'study' && !studyable) target = 'off';
    if (target === (studyOn ? 'study' : translated ? 'translate' : 'off')) return;
    modeToast(target);
    if (opened) { flushUrl(); saveProgress(); }
    keep({ readerView: target });
    translated = target === 'translate'; studyOn = target === 'study'; showView(target);   // (its buttons say so at once, as the engine starts again in it)
    if (inPlace) switchView(); else restart();
  }
  // A view switched in place: the render worker keeps showing the view before until the new one is ready
  // on every page on screen, then swaps in one frame; the new view's text layers built as they are at opening.
  function switchView() {
    textOn = translated || studyOn;
    hoverKey = '';
    idleBuild.clear(); idleSkip.clear();
    worker?.postMessage({ type: 'showView', pic: picOf(), key: keyOf(), text: textOn });
    layers?.stop(); layers = null; nearKey = ''; textured.clear();
    if (textOn) { startLayers({ study: studyLists }); placed = true; textNear(true); } else layerHost.remove();
    syncSide(); update();
  }

  // ── The canvas and its threads ──
  const canvas = document.createElement('canvas');
  canvas.className = 'rx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;z-index:0;display:block;touch-action:manipulation`;   // (a touch pans the document, which moves the camera, and pinches; no wait for a double tap)
  const rgb = (css: string) => {
    const x = new OffscreenCanvas(1, 1).getContext('2d')!;
    x.fillStyle = '#000'; x.fillStyle = css; x.fillRect(0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v / 255);
  };
  // the ground, and a page without its picture as the current engine draws one (a strip row's colour)
  function colours() {
    const probe = document.createElement('div');
    probe.className = 'page-wrap';
    $('stripView').appendChild(probe);
    const card = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { ground: rgb(getComputedStyle(document.body).backgroundColor), card: rgb(card && card !== 'rgba(0, 0, 0, 0)' ? card : getComputedStyle(html).getPropertyValue('--card')) };
  }

  let lastLoaded = '';
  function showLoaded(list: string) {
    lastLoaded = list;
    if (probing) loadLog.push([performance.now(), cur, list]);   // (the benches: the loaded pages as they change)
    if (!debugLoaded) return;
    const on = new Set(list ? list.split(',').map(Number) : []);
    segs.forEach((s, k) => { if (s.classList.contains('debug-loaded') !== on.has(cb + k)) s.classList.toggle('debug-loaded', on.has(cb + k)); });
  }
  // (the benches read engine X's frames as they are drawn: only where one installed its recorder)
  // Pixel benchmarks need the page rectangles and backend, without per-glyph tracing in the timed path.
  const test = (globalThis as any).__rxTest;
  // Static measurement runs only. Queue snapshots keep the page indices
  // and picture variant, without retaining the files themselves.
  const queueLog: [number, string, 'want' | 'read' | 'post' | 'discard', number[]][] | null =
    test === 'pipeline' ? [] : null;
  const probing = typeof (globalThis as any).__rbCount === 'function' || (!!test && test !== 'geometry');
  const probeLog: number[][] = [], loadLog: [number, number, string][] = [], textLog: [number, number, string][] = [];

  // A decode thread, joined to the render worker by the port returned.
  function decoder(): MessagePort {
    const w = new Worker(new URL('./decode-worker.ts', import.meta.url), { type: 'module' });
    const ch = new MessageChannel();
    w.postMessage({ port: ch.port1, bitmap: localStorage.getItem('shiori:readerEngineXDecoder') === '"bitmap"' }, [ch.port1]);   // (a test knob: no ImageDecoder)
    decoders.push(w);
    return ch.port2;
  }
  // ── Stats for nerds (stats.ts): what the render thread reports, with the library's reads made here ──
  let thread: 'worker' | 'page' = 'worker';
  let renderer = '', rendererAs = { kind: '', adapter: '', why: '' }, gpuLosses = 0, lostWhy = '', gpuErr = '';
  // (the Renderer row: what draws, and why it isn't WebGPU where it isn't: the override, WebGPU's own error, or the
  // GPU lost and how often, with the browser's reason)
  function sayRenderer() {
    const k = ({ webgpu: 'WebGPU', webgl2: 'WebGL2', canvas2d: '2D canvas' } as Record<string, string>)[rendererAs.kind] || rendererAs.kind;
    renderer = [`${k}${rendererAs.adapter ? ` · ${rendererAs.adapter}` : ''}${thread === 'page' ? ' · on the page' : ''}`, rendererAs.why,
      gpuLosses ? `lost ${gpuLosses}×${lostWhy ? ` (${lostWhy})` : ''}` : '', gpuErr ? `error: ${gpuErr}` : ''].filter(Boolean).join(' · ');
    syncStats();
  }
  const syncStats = () => { worker?.postMessage({ type: 'stats', on: statsOpen() }); if (statsOpen()) setStat('renderer', renderer); };
  window.addEventListener('rx-stats', syncStats, { signal });
  const mb = (n: number) => n.toFixed(n < 10 ? 1 : 0);
  function showNumbers(s: any) {
    const now = performance.now();
    while (readLog.length && now - readLog[0][0] > 1000) readLog.shift();
    setStat('renderer', renderer);
    setStat('fps', `${s.fps}`);
    setStat('frame', `${s.p50.toFixed(1)} / ${s.p95.toFixed(1)} ms`);
    setStat('slow', `${s.slow}`);
    setStat('painted', `${s.painted}/s`);
    setStat('passed', `${s.passed}/s · ${t('stats.missed', { n: s.missed })}`);
    setStat('grey', `${s.greyPct}%`);
    setStat('page', `${s.page} / ${s.count} · ${t('stats.resident', { n: s.resident })}`);
    setStat('gpu', `${mb(s.texMB)} / ${mb(s.texBudgetMB)} MB`);
    setStat('changes', `${s.evicted} / ${s.switched}`);
    setStat('gpu_text', s.textBudgetMB ? `${mb(s.textMB)} / ${mb(s.textBudgetMB)} MB · ${s.glyphs}` : '–');   // (the atlas's texels holding fields, and how many)
    setStat('ram', `${mb(s.fileMB)} / ${mb(s.fileBudgetMB)} MB · ${s.files}`);
    setStat('decoders', `${s.busy} / ${s.threads}`);
    setStat('queue', `${s.queued} · ${s.uploads}`);
    setStat('decodes', `${s.decodes}/s · ${Object.entries(s.formats).map(([f, ms]) => `${f} ${ms} ms`).join(', ') || '–'}`);
    setStat('drops', `${s.drops}/s`);
    setStat('upload', `${s.uploadMs} ms`);
    setStat('reads', `${mb(readLog.reduce((a, r) => a + r[1], 0) / 2 ** 20)} MB/s · ${reading.size}`);
    setStat('camera', `${Math.round(s.vel)}/s → ${s.aim}`);
    graphSample({ fps: s.fps, p95: s.p95, painted: s.painted, passed: s.passed, decodes: s.decodes, uploadMs: s.uploadMs, gpuMB: s.texMB, gpuBudgetMB: s.texBudgetMB });
  }
  function onWorker(e: MessageEvent) {
    const m = e.data;
    if (stopped) return;
    switch (m.type) {
      case 'ready':
        loadingScreen.style.display = 'none';
        gestures.open(saved);
        rendererAs = { kind: m.backend, adapter: m.adapter || '', why: m.why || '' }; gpuMaxDim = m.maxDim || gpuMaxDim;
        if (m.why) console.warn('[reader] WebGPU:', m.why);   // (the reasons, logged where a page's console shows them)
        sayRenderer();
        (globalThis as any).__rbCount?.('shown', cur + 1);
        break;
      case 'animationFallback': handOff('animated image decoder unavailable'); break;
      case 'fail': handOff('no way to draw'); break;   // (not even a 2D canvas: gpu.ts)
      case 'gpuLost': (globalThis as any).__rxLost = m.losses; gpuLosses = m.losses; lostWhy = m.why || ''; console.warn('[reader] GPU lost:', lostWhy); sayRenderer(); break;   // (the worker builds a new device; the pages come back)
      case 'gpuBack': rendererAs = { ...rendererAs, kind: m.backend, why: m.why || '' }; sayRenderer(); break;
      case 'gpuError': gpuErr = m.why || ''; console.warn('[reader] GPU error:', gpuErr); sayRenderer(); break;
      case 'want':
        want = m.got == null ? m.list : m.list.filter((i: number) => !((sentAt.get(i) ?? 0) > m.got));
        queueLog?.push([performance.timeOrigin + performance.now(), picOf(), 'want', want.slice()]);
        pumpFiles();
        break;
      case 'loaded': showLoaded(m.list); break;
      case 'texted': texted(m.list); break;
      case 'at': if (m.gen === viewGen) { shownAt(m); textAt(m); } break;
      case 'drawn': drawnNow = m.list; break;
      case 'stats': showNumbers(m.s); if (probing || (globalThis as any).__rxTest) (globalThis as any).__rxStats = m.s; break;
      // Automatic decode threads: more while they make pages faster, one let go where it made them slower
      case 'more': { const ps = Array.from({ length: m.n }, decoder); worker!.postMessage({ type: 'ports', ports: ps }, ps); break; }
      case 'fewer': for (const d of decoders.splice(decoders.length - m.n)) d.terminate(); break;
      case 'dims':
        if (dims[m.i]) break;
        // (a page's box is its original's, whatever picture a view draws in it: a translation's clean page or
        // translated picture may be another size, even a hair another shape; their size as decoded is not the
        // page's, which is read off the original instead)
        if (picOf() !== 'o' && !readPlain.has(m.i)) originalDims(m.i); else setDims(m.i, m.w, m.h);
        break;
      case 'log': if (probing) probeLog.push(m.buf); break;
      case 'dump': if (probing || (globalThis as any).__rxTest) (globalThis as any).__rxDump = m.state; break;
      case 'wordsAt': if (probing || (globalThis as any).__rxTest) (globalThis as any).__rxWords = { first: m.first, last: m.last }; break;
    }
  }
  function setDims(i: number, w: number, h: number) {
    const anchor = cur, off = S ? camY - S.y[anchor] : 0;
    dims[i] = { w, h };
    worker!.postMessage({ type: 'dims', i, w, h });
    relayout();
    if (S) camY = S.y[anchor] + off;
    sendCam();   // (single and double page too: the document's scroll is the page's size)
  }
  const sizing = new Set<number>();
  async function originalDims(i: number) {
    if (sizing.has(i)) return;
    sizing.add(i);
    try {
      const p = studyFor(urls[i])?.page;
      const d = p?.w > 0 && p?.h > 0 ? p : await readOriginal(i).then((b) => (b ? imageSize(b) : null));
      if (d && !stopped && !dims[i] && worker) setDims(i, d.w, d.h);
    } finally { sizing.delete(i); }
  }

  async function open() {
    if (!gid) { handOff('no gallery'); return; }
    $('tbGallery').textContent = `#${gid}`;
    const opening = takeOpening(gid, pageParam) || readOpening(gid, pageParam);
    if (!await opening.opened) { releaseOpening(opening); if (!stopped) handOff('not in the library'); return; }
    const o = await opening.ready;
    if (stopped) { releaseOpening(opening); return; }
    const isSeries = !!o?.series;
    const why = !o ? 'not in the library' : o.start < 0 || !o.pages[o.start]?.count ? 'nothing to show' : '';
    if (why) { releaseOpening(opening); handOff(why); return; }
    // every chapter's pages back to back (a chapter with nothing to show left out, as the current engine does)
    series = isSeries ? o.series : null; seriesTotal = o.members || 1;
    chs = []; urls = [];
    let startAt = 0;
    const savedMode = ['single', 'double', 'strip', 'double-strip'].includes(o.saved?.readerMode) ? o.saved.readerMode : 'strip';
    scoped = isSeries && o.saved?.readerStripMode === 'chapter' && isStrip(savedMode) ? { list: [], at: 0 } : null;
    o.refs.forEach((c: { id: unknown; num: number; title?: string; kind?: string }, k: number) => {
      const { held, count: n } = o.pages[k];
      if (!n) return;
      if (scoped) {
        if (k === o.start) scoped.at = scoped.list.length;
        scoped.list.push({ id: String(c.id), num: c.num, kind: c.kind, title: c.title || pickTitle(o.metas[k], navigator.language) || '', start: 0, count: n, meta: o.metas[k] });
        if (k !== o.start) return;
      }
      if (k === o.start) startAt = urls.length;
      chs.push({ id: String(c.id), num: c.num, kind: c.kind, title: c.title || pickTitle(o.metas[k], navigator.language) || '', start: urls.length, count: n, meta: o.metas[k] });
      for (let p = 1; p <= n; p++) urls.push(held.get(p));
    });
    count = urls.length;
    // (the sizes read are the opened chapter's; the others' pages take its median page's shape, as still to come)
    dims = Array.from({ length: count }, (_, i) => { const d = i >= startAt ? o.dims?.[i - startAt + 1] : null; return d?.w > 0 && d?.h > 0 && i - startAt < o.pages[o.start].count ? { w: d.w, h: d.h } : undefined; });
    // pages still to come keep the gallery's median page's shape until they come (reader spec §5)
    const ratios = dims.filter(Boolean).map((d) => d!.h / d!.w).sort((a, b) => a - b);
    medRatio = ratios.length ? ratios[ratios.length >> 1] : 0;
    growing.clear();
    o.refs.forEach((c: { id: unknown }, k: number) => { if (o.pages[k].count && !(Number(o.metas[k]?.numPages) > 0)) growing.add(String(c.id)); });
    missing = urls.filter((u) => !u).length;
    saved = { ...(o.saved || {}) };
    cards = saved.readerChapterDivider !== false;
    cur = Math.max(startAt, Math.min(startAt + o.pages[o.start].count - 1, startAt + o.within - 1));
    translated = o.view.view === 'translate'; studyOn = o.view.view === 'study'; textOn = translated || studyOn;
    display = o.view.display === 'text' ? 'text' : 'image';
    // (a chapter whose translation is under way too: its view offered, each page as it comes, live)
    translatable = o.refs.some((_: unknown, k: number) => !!o.metas[k]?.translated || !!o.translating?.[k]);
    // (study layers listed later, below, where the opening had none: known already if the engine started again)
    studyable = (o.study instanceof Map && [...o.study.values()].some((l) => l?.length)) || (viewsOf?.gid === gid && viewsOf.studyable);
    opened = true;
    viewsOf = { gid, translatable, studyable };
    if (o.study instanceof Map) studyLists = o.study;
    if (o.first?.record) {
      if (o.first.record.translated == null && o.first.record.studyBg == null) readPlain.add(cur);
      if (textOn) notePictures(urls[cur], layerPictures(cur, o.first.record));
      const b = translated ? pageSource(o.first.record, true, display)
        : (studyOn && studyClean() && o.first.record.studyBg) || o.first.record.blob;
      if (b instanceof Blob) firstBlob = { i: cur, blob: b };
    }
    // study mode offered where the gallery has study layers (read here where the opening didn't)
    if (!studyable && !o.study) api.derived.studyList(gid).then((l: unknown[]) => {
      if (stopped || !l?.length) return;
      if (!series && !studyLists && !revisions.size) studyLists = new Map([[gid, l]]);
      studyable = true; viewsOf = { gid, translatable, studyable }; syncSide();
    }).catch(() => {});
    releaseOpening(opening);
    mode = ['single', 'double', 'strip', 'double-strip'].includes(saved.readerMode) ? saved.readerMode : 'strip';
    fit = ['off', 'width', 'height'].includes(saved.readerFitMode) ? saved.readerFitMode : 'off';
    zoom = Number(saved.readerPageZoom) || 1;
    gap = saved.readerPageGap ?? 4; fitMax = Number(saved.readerFitMaxWidth) || 1;
    rtl = (saved.readerPageDirection || saved.readerDirection) === 'rtl';
    cover = saved.readerCoverOffset === true; smooth = saved.readerSmoothScroll !== false; debugLoaded = saved.readerDebugLoaded === true;
    dimValue = dimOf(saved.readerDim);
    if (isStrip(mode) && zoom > 1) zoom = 1;
    // the frame: the current engine's views give way to the canvas
    for (const id of ['singleView', 'doubleView', 'stripView', 'dividerPage']) { const el = $(id); el.classList.remove('active'); el.style.display = 'none'; }
    const { ground, card } = colours();
    viewport.prepend(canvas);
    canvas.after(spinHost, cardHost);
    syncChapter();
    modeToggle.dataset.state = mode;
    for (const [id, m] of [['modeSingle', 'single'], ['modeDouble', 'double'], ['modeStrip', 'strip'], ['modeDoubleStrip', 'double-strip']]) $(id).classList.toggle('active', m === mode);
    placeBar(saved.readerProgressPosition || 'bottom');
    relayout();
    buildBar();
    syncZoom();
    syncSide();
    syncAuto();
    // the thumbnail strip (thumbs.ts), open again where it was left open once the first pages have come, as the
    // current engine's (its reads would otherwise come before theirs)
    th = thumbStrip({
      // (a series: the chapter being read)
      signal, scope: () => ({ base: cb, count: cn }), key: (i) => urls[i], ref: (i) => ({ gid: gidOf(i), n: numOf(i) }), read: readOriginal,
      strip: () => !!S, cur: () => cur,
      prop: () => (S ? propOf(camY) : cn > 1 ? (cur - cb) / (cn - 1) : 0), endP: () => (S ? propOf(Math.min(scrollMax(), S.y[cb + cn - 1] + S.h[cb + cn - 1] - room(V))) : 1),   // (the chapter's last page's bottom at the screen's)
      scrubTo: (p) => {
        if (S) { camY = yOfProp(p); sendCam(); return; }
        const i = cb + Math.round(p * (cn - 1));
        if (i !== cur && !(SP[spread] || []).includes(i)) goTo(i, true);
      },
      pick: (i) => { goTo(i, true); if (S) pickY = camY; },
      aim: (p) => { const i = S ? stripPage(V, S, yOfProp(p)) : cur; if (i !== cur) { cur = i; pageChanged(); } },
      rest,
      picking: () => pickY !== null,
      busy: () => performance.now() - busyAt < 250,
      opened: () => syncSide(),
    });
    th.applyHeight(Number(saved.readerThumbHeight) || 88);
    if (saved.readerThumbsOpen) later(() => th?.setOpen(true), 1500);
    // the threads
    const ports: MessagePort[] = [];
    for (let k = 0; k < B.threads; k++) ports.push(decoder());
    const main = onPage();
    thread = main ? 'page' : 'worker';
    worker = main ? await renderOnPage() : new Worker(new URL('./render-worker.ts', import.meta.url), { type: 'module' });
    if (stopped) { worker.terminate(); worker = null; return; }
    worker.onmessage = onWorker;
    // (a worker that didn't start: the engine started again with its render thread on the page)
    if (!main) worker.onerror = () => { if (!stopped) { workerFailed = true; restart(); } };
    const start = cur;
    if (S) camY = S.y[start]; else { spread = spreadOf(SP, start); camY = 0; }
    cur = S ? stripPage(V, S, camY) : lead(spread);
    if (S && cur !== start) { camY = Math.max(0, S.y[start]); cur = rowFirst(S, start); }
    // text over the pages (a translation or study layers in the gallery): drawn by the render thread, its glyphs by a
    // worker of their own (glyph-worker.ts); views switch in place
    const gt = textOn || translatable || studyable;
    inPlace = gt;
    let glyphPort: MessagePort | null = null;
    if (gt) {
      glyphWorker = new Worker(new URL('./glyph-worker.ts', import.meta.url), { type: 'module' });
      const ch = new MessageChannel();
      glyphWorker.postMessage({ port: ch.port1, hb: new URL(`${siteRoot}vendor/harfbuzzjs/index.mjs`, location.href).href }, [ch.port1]);   // (HarfBuzz: served as files)
      glyphPort = ch.port2;
    }
    const off = main ? null : canvas.transferControlToOffscreen();
    if (textOn) startLayers(o);
    worker.postMessage({ type: 'init', gen: viewGen, pic: picOf(), key: keyOf(), text: textOn, canvas: main ? canvas : off, view: V, dpr: devicePixelRatio || 1, count, dims: dims.map((d) => d || null), ground, card,
      textureBytes: B.textureBytes, burst: burstBytes(), fileReserve: fileReserveBytes(), fileBytes: B.fileBytes, ports, absent: urls.map((u, i) => (u ? -1 : i)).filter((i) => i >= 0), adapt: B.adapt ? B.maxThreads : 0, cam: { y: camY, s: spread }, probe: probing, atlas: probing && Number(localStorage.getItem('shiori:readerEngineXAtlas')) || 0,
      backend: ({ '"webgl2"': 'webgl2', '"none"': 'none', '"fail"': 'fail' } as Record<string, string>)[localStorage.getItem('shiori:readerEngineXBackend') || ''] || 'auto', grey: localStorage.getItem('shiori:readerEngineXGrey') === 'true', glyphPort }, [...(off ? [off] : []), ...ports, ...(glyphPort ? [glyphPort] : [])]);
    // Overlap the first library reads with worker and GPU setup. Use
    // the normal queue so an opening picture, a view change or a later
    // request from the worker cannot cause a duplicate read.
    want = [...new Set([start, cur, ...onScreen(camY, spread)])].slice(0, READS);
    for (let i = cur + 1; want.length < READS && i < count; i++) if (!want.includes(i)) want.push(i);
    queueLog?.push([performance.timeOrigin + performance.now(), picOf(), 'want', want.slice()]);
    pumpFiles();
    if (dimValue) worker.postMessage({ type: 'dim', value: dimValue / 100 });
    sizeDoc();   // (the document scrolls as far as the pages do from the start: a page taller than the window)
    pageChanged();
    // what the benches read (where one is recording)
    if (probing || (globalThis as any).__rxTest) (globalThis as any).__rx = { box: (n: number) => boxOf(n - 1, S ? lastShown.y : camY, spread), drawn: (n: number) => drawnNow.split(',').includes(String(n - 1)), drawnList: () => (drawnNow ? drawnNow.split(',').map((i) => +i + 1) : []), pages: () => (S ? [] : (SP[spread] || []).map((i) => boxOf(i, camY, spread)).filter(Boolean)), get cur() { return cur + 1; }, get count() { return count; }, get tier() { return `${rendererAs.kind}/${thread}`; }, get why() { return rendererAs.why; }, get losses() { return gpuLosses; }, get mode() { return mode; }, get key() { return keyOf(); }, log: probeLog, loadLog, textLog, queueLog, stages, drawMs, get loaded() { return lastLoaded; }, get textPlan() { return { ...textPages([...new Set([...onScreen(last.y, last.s), ...last.drawn])]), textDir, readDir, textLat, reads: sceneReads, buildMs: layers?.buildMs() ?? 0, textured: [...textured], idle: [...idleBuild.keys()], idleSkip: [...idleSkip], wraps: [...(layers?.wraps().keys() || [])] }; }, budget: B, goTo: (n: number) => goTo(n - 1), scene: (n: number, letters = false) => { (globalThis as any).__rxLetters = letters; const w = layers?.wraps().get(n - 1), s = w && sceneOf(w); (globalThis as any).__rxLetters = false; return s && { keys: s.keys, g: [...s.g] }; }, dump: () => worker?.postMessage({ type: 'dump' }), textOff: (on: boolean | 'outline') => worker?.postMessage({ type: 'textOff', on }), smallAs: (as: string, only: object | null = null) => worker?.postMessage({ type: 'smallAs', as, only }), wordsAt: (clear = false) => worker?.postMessage({ type: 'wordsAt', clear }), lose: () => worker?.postMessage({ type: 'lose' }) };
    if (test === 'geometry') (globalThis as any).__rx.measureScene = { ...sceneReader(), reference: sceneOf };
  }
  open().catch((err) => { if (!stopped) { console.error(err); handOff('failed to open'); } });

  return {
    stop() {
      if (stopped) return;
      saveProgress();
      flushUrl();
      stopped = true;
      abort.abort();
      closePageMenu();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      setSettingsOpen(false); setKeysOpen(false);
      endPageNav?.();
      worker?.postMessage({ type: 'stop' });
      const w = worker;
      worker = null;
      setTimeout(() => w?.terminate(), 200);   // (after it has let its GPU pictures go)
      for (const d of decoders) d.terminate();
      glyphWorker?.terminate();
      canvas.remove();
      layers?.stop(); layerHost.remove(); clearTimeout(placeTimer); clearTimeout(sizeTimer);
      cancelAnimationFrame(autoRaf); autoBar.remove();
      dropJobs(); liveTimers.forEach((h) => clearTimeout(h)); closePageProperties(); closeFeedback(); clearPageStatus();
      delete (globalThis as any).__rx;
      was.doc();
      html.classList.remove('reader-engine-x');
      document.title = was.title;
    },
  };
}
