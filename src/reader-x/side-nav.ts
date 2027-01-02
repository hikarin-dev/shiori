// reader-x/side-nav.ts — the side navigation under engine X: the frame's chapter pill, rail of buttons, and fit and
// zoom (src/routes/reader/frame.html), placed by reader.css from the names set here, as the current engine sets
// them (app/js/reader.js _applyNavChrome, _syncSideNav, _syncSideZoom): html/body.reader-side-nav for the
// navigation chosen, body.reader-side-hidden and html.reader-controls-hidden while hidden (X, N, a menu tap),
// html.sn-settling while it moves to a new place, and the panels' sizes (--sn-pill-w …) for CSS to place by. The
// route sets the first of them before the frame paints (src/routes/reader/names.ts), from the same settings.
import { snSvg, SN_MODE_SVG, SN_PLAY, READER_PIN_SVG, READER_UNPIN_SVG } from '@lib/reader-icons.js';
import { t } from '@lib/i18n.js';
import { formatCount } from '@lib/format.js';
import type { Mode, Fit } from './layout';

export type SideState = {
  mode: Mode; fit: Fit; zoom: number; zoomMin: number; zoomMax: number;
  counter: string;        // the pill: a gallery's page, as the counter
  topUsable: boolean;     // back to top: in the strip once it is scrolled down
  translatable: boolean; studyable: boolean; translated: boolean; study: boolean;
  thumbs: boolean;        // the thumbnails open
};
export type SideActions = {
  mode(next: Mode): void; settings(): void; keys(): void; top(): void; fit(): void;
  room(): void;   // the room the top bar takes changed (pinned or not, the navigation's layout)
  // what the engine doesn't do yet: the control pressed, pressed again where it is done
  other(id: string): void;
  // a series: the chapter before or after (the pill's arrows), or one picked from its list
  stepChapter(d: number): void; pickChapter(k: number): void;
};
// A series' chapter, for the pill: its label (Ch. N), how many the series has, its list (each chapter's label and title)
export type SideChapter = { label: string; total: number; at: number; list: { label: string; title: string }[]; owner?: string };

const MODES: Record<Mode, { next: Mode; tip: string }> = {
  single: { next: 'double', tip: 'kb.single' }, double: { next: 'strip', tip: 'kb.double' }, strip: { next: 'double-strip', tip: 'kb.strip' },
  'double-strip': { next: 'single', tip: 'kb.double_strip' },
};
const FIT_WIDTH = snSvg('<path d="m18 8 4 4-4 4"/><path d="M2 12h20"/><path d="m6 8-4 4 4 4"/>');
const FIT_HEIGHT = snSvg('<path d="M12 2v20"/><path d="m8 18 4 4 4-4"/><path d="m8 6 4-4 4 4"/>');

export function sideNav(signal: AbortSignal, gid: string, act: SideActions) {
  const html = document.documentElement, body = document.body;
  const $ = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const [snMode, snTranslate, snStudy, snThumbs, snAuto, snSettings, snKeys, snTop, snFit, snZoomOut, snZoomIn, snChPrev, snChNext, snChLabel, snChNum, snChTotal, snOverview] =
    ['snMode', 'snTranslate', 'snStudy', 'snThumbs', 'snAuto', 'snSettings', 'snKeys', 'snTop', 'snFit', 'snZoomOut', 'snZoomIn', 'snChPrev', 'snChNext', 'snChLabel', 'snChNum', 'snChTotal', 'snOverview'].map($);
  let side = localStorage.getItem('shiori-reader-nav') !== 'top';
  let pinned = localStorage.getItem('shiori-reader-side-pin') !== '0';
  // the top bar: pinned, it takes its room over the pages; unpinned (the default), it shows while pointed at
  // (its reveal strip along the top) or after the wheel is turned up a while, and goes as the pages move on
  let topPinned = localStorage.getItem('shiori-reader-pin') === '1', wheelUps = 0;
  const pinBtn = $('readerPinBtn'), topbar = $('topbar'), reveal = $('topbarReveal');
  const REVEAL_UNITS = 10;   // (the current engine's READER_NAV_REVEAL_UNITS)
  const on = (b: HTMLElement, v: boolean) => { b.classList.toggle('is-on', v); b.setAttribute('aria-pressed', String(v)); };
  const tip = (b: HTMLElement, key: string) => { b.dataset.tip = t(key); b.setAttribute('aria-label', t(key)); };

  function settle() {
    html.classList.add('sn-settling');
    requestAnimationFrame(() => requestAnimationFrame(() => html.classList.remove('sn-settling')));
  }
  const hideTop = () => { wheelUps = 0; body.classList.remove('reader-nav-auto'); };
  function apply() {
    html.classList.toggle('reader-side-nav', side);
    body.classList.toggle('reader-side-nav', side);
    body.classList.toggle('reader-side-hidden', side && !pinned);
    body.classList.toggle('reader-unpinned', side || !topPinned);
    html.classList.toggle('reader-controls-hidden', side ? !pinned : !topPinned);
    body.classList.remove('reader-nav-hover');
    hideTop();
    pinBtn.innerHTML = topPinned ? READER_PIN_SVG : READER_UNPIN_SVG;
    pinBtn.dataset.tip = t(topPinned ? 'rd.tip_unpin' : 'rd.tip_pin');
    // hidden, they let go of the focus that would hold them up
    if (side && !pinned && (document.activeElement as Element | null)?.closest?.('#sideNav, #sideZoom')) (document.activeElement as HTMLElement).blur();
  }

  // the panels' sizes, for reader.css to place them by: only a change is written
  const sizes = new ResizeObserver(() => {
    const root = html.style;
    for (const [key, id] of [['pill', 'snChapter'], ['zoom', 'sideZoom'], ['rail', 'snRail']]) {
      const el = document.getElementById(id);
      if (!el) continue;
      const { width, height } = el.getBoundingClientRect();
      for (const [name, px] of [[`--sn-${key}-w`, width], [`--sn-${key}-h`, height]] as const) {
        if (px && root.getPropertyValue(name) !== `${px}px`) root.setProperty(name, `${px}px`);
      }
    }
  });
  for (const id of ['snChapter', 'sideZoom', 'snRail']) { const el = document.getElementById(id); if (el) sizes.observe(el); }
  signal.addEventListener('abort', () => sizes.disconnect());

  // a single gallery: the pill is its page, with no chapters to step through; the overview is the gallery's
  snChPrev.hidden = snChNext.hidden = true;
  snChLabel.disabled = true;
  delete snChLabel.dataset.tip;
  snChTotal.textContent = '';
  if (gid) (snOverview as unknown as HTMLAnchorElement).href = `./overview?g=${encodeURIComponent(gid)}`;
  snFit.parentElement!.style.display = '';
  snAuto.innerHTML = SN_PLAY;
  tip(snAuto, 'rd.tip_autoscroll');

  let state: SideState | null = null, last = '', chapter: SideChapter | null = null;
  const chList = $('snChList');
  const listOpen = () => body.classList.contains('sn-pop-open');
  const closeList = () => body.classList.remove('sn-pop-open');
  function openList() {
    if (!chapter) return;
    chList.replaceChildren(...chapter.list.map((c, k) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = k === chapter!.at ? 'sn-ch current' : 'sn-ch';
      const num = document.createElement('span');
      num.className = 'sn-ch-num'; num.textContent = c.label;
      row.append(num);
      if (c.title) { const title = document.createElement('span'); title.className = 'sn-ch-title'; title.textContent = c.title; row.append(title); }
      row.addEventListener('click', () => { closeList(); act.pickChapter(k); });
      return row;
    }));
    body.classList.add('sn-pop-open');
    chList.querySelector('.current')?.scrollIntoView({ block: 'center' });
  }
  snChPrev.addEventListener('click', () => act.stepChapter(-1), { signal });
  snChNext.addEventListener('click', () => act.stepChapter(1), { signal });
  snChLabel.addEventListener('click', () => (listOpen() ? closeList() : openList()), { signal });
  $('snChaptersClose').addEventListener('click', closeList, { signal });
  signal.addEventListener('abort', closeList);
  snMode.addEventListener('click', () => state && act.mode(MODES[state.mode].next), { signal });
  snSettings.addEventListener('click', () => act.settings(), { signal });
  snKeys.addEventListener('click', () => act.keys(), { signal });
  snTop.addEventListener('click', () => act.top(), { signal });
  snFit.addEventListener('click', () => act.fit(), { signal });
  for (const b of [snTranslate, snStudy, snThumbs]) {   // (the play button: engine.ts, with its speed drag)
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); act.other(b.id); }, { signal, capture: true });
  }

  function sync(s: SideState) {
    // A page step changes the label without replacing either SVG or
    // invalidating the styles of every button in the rail.
    const { counter, ...controls } = s;
    const key = JSON.stringify(controls);
    if (key === last && counter === state?.counter) return;
    const label = chapter ? chapter.label : counter;
    if (snChNum.textContent !== label) snChNum.firstChild!.nodeValue = label;
    state = s;
    if (key === last) return;
    last = key;
    snMode.innerHTML = SN_MODE_SVG[s.mode];
    tip(snMode, MODES[s.mode].tip);
    snTranslate.hidden = snStudy.hidden = !(s.translatable || s.studyable);
    snTranslate.disabled = !s.translatable;
    snStudy.disabled = !s.studyable;
    on(snTranslate, s.translated); on(snStudy, s.study); on(snThumbs, s.thumbs);
    tip(snTranslate, s.translated ? 'rd.tip_translate_on' : 'rd.tip_translate');
    tip(snStudy, s.study ? 'rd.tip_study_on' : 'rd.tip_study');
    if (snTop.disabled === s.topUsable) snTop.disabled = !s.topUsable;
    snZoomOut.disabled = s.zoom <= s.zoomMin + 0.001;
    snZoomIn.disabled = s.zoom >= s.zoomMax - 0.001;
    snFit.innerHTML = s.fit === 'width' ? FIT_WIDTH : FIT_HEIGHT;
    on(snFit, s.fit !== 'off');
    tip(snFit, s.fit === 'width' ? 'kb.fit_width' : 'kb.fit_height');
  }

  pinBtn.style.display = '';
  pinBtn.addEventListener('click', () => { setTopPin(!topPinned); }, { signal });
  function setTopPin(p: boolean) {
    topPinned = p;
    try { localStorage.setItem('shiori-reader-pin', p ? '1' : '0'); } catch {}
    if (!p && (document.activeElement as Element | null)?.closest?.('#sideZoom')) (document.activeElement as HTMLElement).blur();
    apply();
    act.room();
  }
  reveal.addEventListener('pointerenter', () => { if (!topPinned) body.classList.add('reader-nav-hover'); }, { signal });
  reveal.addEventListener('pointerleave', (e) => { if (!topbar.contains(e.relatedTarget as Node)) body.classList.remove('reader-nav-hover'); }, { signal });
  topbar.addEventListener('pointerleave', (e) => { if (e.relatedTarget !== reveal) body.classList.remove('reader-nav-hover'); }, { signal });

  settle();
  apply();
  return {
    sync,
    get side() { return side; },
    // the room the top bar takes over the pages (CSS px): pinned and in use, its height
    topRoom() { return !side && topPinned ? (parseFloat(getComputedStyle(html).getPropertyValue('--topbar-h')) || 54) : 0; },
    // the pages scrolled by the wheel (not a turn): up a while shows an unpinned top bar, down hides it
    wheel(dy: number) {
      if (side || topPinned || !dy) return;
      if (dy < 0) { if (!body.classList.contains('reader-nav-auto') && ++wheelUps >= REVEAL_UNITS) { wheelUps = 0; body.classList.add('reader-nav-auto'); } }
      else hideTop();
    },
    movedOn() { if (!side && !topPinned) hideTop(); },
    // the chapter being read, in a series (the current engine's _syncSideChapter); null: a single gallery
    chapter(c: SideChapter | null) {
      chapter = c;
      snChPrev.hidden = snChNext.hidden = !c;
      snChLabel.disabled = !c;
      if (c) snChLabel.dataset.tip = t('rd.chapters'); else delete snChLabel.dataset.tip;
      snChTotal.textContent = c ? ` / ${formatCount(c.total)}` : '';
      if (c) { snChPrev.disabled = c.at <= 0; snChNext.disabled = c.at >= c.list.length - 1; }
      if (c?.owner) (snOverview as unknown as HTMLAnchorElement).href = `./overview?g=${encodeURIComponent(c.owner)}`;
      last = '';
      if (state) sync(state);
    },
    // Reader settings → Navigation, and its place
    layout(next: string) { side = next !== 'top'; settle(); apply(); act.room(); },
    place() { settle(); },
    // X, N and the menu zone toggle the side controls or pin and unpin the top bar.
    toggle() {
      if (!side) { setTopPin(!topPinned); return; }
      pinned = !pinned; try { localStorage.setItem('shiori-reader-side-pin', pinned ? '1' : '0'); } catch {} apply();
    },
  };
}
