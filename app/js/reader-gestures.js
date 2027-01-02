// The same map drives hit testing, the settings diagram and the opening hint.
// Navigation direction is the horizontal part of the chosen inversion.
// Page order within a spread is independent.
export const tapLayouts = ['default', 'l', 'kindle', 'edge', 'sides', 'disabled'];
export const tapInversions = ['none', 'horizontal', 'vertical', 'both'];

const horizontal = v => v === 'horizontal' || v === 'both';

// Each rectangle is [left, top, width, height, turn] on a three-by-three grid.
export function tapMap(layout, invert, strip) {
  const layouts = {
    l: [[0,0,3,1,-1], [0,1,1,1,-1], [1,1,1,1,0], [2,1,1,1,1], [0,2,3,1,1]],
    kindle: [[0,0,3,1,0], [0,1,1,2,-1], [1,1,2,2,1]],
    edge: [[0,0,1,3,1], [1,0,1,2,0], [1,2,1,1,-1], [2,0,1,3,1]],
    sides: [[0,0,1,3,-1], [1,0,1,3,0], [2,0,1,3,1]],
    disabled: [[0,0,3,3,0]],
  };
  /** @type {number[][]} */
  const areas = layouts[layout] || (strip ? layouts.l : layouts.sides);
  const h = horizontal(invert);
  const v = invert === 'vertical' || invert === 'both';
  return areas.map(([x,y,w,d,dir]) => {
    const col = h ? 3 - x - w : x, row = v ? 3 - y - d : y;
    return { dir, top: row === 0 && d === 1, bottom: row > 0 && row + d === 3, area: (row + 1) + '/' + (col + 1) + '/span ' + d + '/span ' + w,
      contains: (i, j) => i >= col && i < col + w && j >= row && j < row + d };
  });
}

// The middle zone covers a third of the narrowest visible page, centred
// on the spread. The outer thirds also take the margins on their side.
export function tapColumns(boxes, width) {
  let left = width, right = 0, narrow = width;
  for (const [x, w] of boxes) {
    if (!(w > 0) || x >= width || x + w <= 0) continue;
    left = Math.min(left, x);
    right = Math.max(right, x + w);
    narrow = Math.min(narrow, w);
  }
  const mid = (Math.max(0, left) + Math.min(width, right)) / 2;
  return [mid - narrow / 6, mid + narrow / 6];
}

const controls = 'button,a,input,textarea,select,[contenteditable],.chd,.bubble-box,.study-text';
export function readerGestures(o) {
  const { viewport, signal } = o;
  let prefs = {}, hint, timer, press, suppress = false, lastTurn = -Infinity;
  const key = () => o.strip() ? 'readerTapStrip' : 'readerTapPages';
  const rtl = () => horizontal(prefs[key()]?.invert);
  /** @returns {'ltr' | 'rtl'} */
  const direction = () => rtl() ? 'rtl' : 'ltr';
  function values() {
    const p = prefs[key()] || {};
    return { navDirection: direction(), tapLayout: tapLayouts.includes(p.layout) ? p.layout : 'default',
      tapInvert: tapInversions.includes(p.invert) ? p.invert : 'none', tapOverlay: prefs.readerTapOverlay === true };
  }
  function map() {
    const v = values();
    return tapMap(v.tapLayout, v.tapInvert, o.strip());
  }
  const columns = () => tapColumns(o.boxes(), innerWidth);
  let preview;
  function refresh() {
    const el = preview || hint;
    if (!el) return;
    const [l, r] = columns();
    el.style.gridTemplateColumns = l + 'px ' + (r - l) + 'px 1fr';
  }
  // The settings preview changes from display:none to full screen on hover.
  // Observe that change without polling the page layout while reading.
  const observer = new ResizeObserver(([entry]) => {
    preview = entry.contentRect.width ? entry.target : null;
    refresh();
  });
  function watch(el) {
    document.body.classList.toggle('tap-settings', !!el);
    observer.disconnect();
    preview = null;
    if (el) observer.observe(el);
  }
  function hide() { clearTimeout(timer); hint?.remove(); hint = null; }
  function show() {
    hide();
    hint = document.createElement('div');
    hint.className = 'tap-hint';
    hint.dir = 'ltr';
    hint.setAttribute('aria-hidden', 'true');
    for (const { dir, area } of map()) {
      const cell = document.createElement('div');
      cell.dataset.action = dir;
      cell.style.gridArea = area;
      cell.textContent = o.label(dir);
      hint.append(cell);
    }
    refresh();
    viewport.append(hint);
    timer = setTimeout(hide, 1700);
  }
  function save(field, value) {
    const k = field === 'overlay' ? 'readerTapOverlay' : key();
    prefs[k] = field === 'overlay' ? value : { ...prefs[k], [field]: value };
    if (field === 'invert') {
      // Keep both modes explicit so the legacy direction cannot leak into the other one.
      const { readerTapPages, readerTapStrip } = prefs;
      o.save({ readerTapPages, readerTapStrip, readerNavDirection: direction() });
    } else o.save({ [k]: prefs[k] });
  }
  const motion = () => o.animate() && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A touch screen alone can be a laptop. Only a drag supplies an offset.
  const mobile = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function slide(dir, offset = 0) {
    if ((!offset && !mobile) || !motion() || o.pan()) return null;
    // A repeated key or a burst of turns must not queue animations.
    const now = performance.now(), rapid = now - lastTurn < 160;
    lastTurn = now;
    return !rapid || offset ? { side: dir * (rtl() ? -1 : 1), offset } : null;
  }
  function cancel() {
    if (press?.drag) o.drag(0, 0);
    press = null;
  }
  const was = viewport.style.touchAction;
  function sync() {
    refresh();
    const value = o.strip() || o.pan() ? was : 'pan-y pinch-zoom';
    if (viewport.style.touchAction !== value) { cancel(); viewport.style.touchAction = value; }
  }
  signal.addEventListener('abort', () => { hide(); watch(null); press = null; viewport.style.touchAction = was; }, { once: true });
  window.addEventListener('blur', cancel, { signal });
  window.addEventListener('resize', () => { cancel(); sync(); }, { signal });
  window.addEventListener('wheel', () => { hide(); cancel(); }, { signal, capture: true, passive: true });
  window.addEventListener('keydown', () => { hide(); cancel(); }, { signal, capture: true });
  window.addEventListener('pointerdown', e => {
    hide();
    if (!e.isPrimary || e.button !== 0) { cancel(); return; }
    suppress = false;
    if (!viewport.contains(e.target) || e.target.closest(controls) || e.ctrlKey || o.busy() ||
        (o.strip() ? e.pointerType !== 'mouse' : o.pan()) || window.visualViewport?.scale > 1) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, prev: e.clientX, time: e.timeStamp, speed: 0 };
  }, { signal, capture: true });
  function move(e) {
    if (!press || press.id !== e.pointerId) return;
    const p = press, dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.drag) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      suppress = true;
      // In the strip track mouse motion only to discard the click the browser sends on release.
      if (o.strip() || Math.abs(dx) <= 1.25 * Math.abs(dy)) { press = null; return; }
      p.drag = true;
      if (e.type === 'pointermove') try { viewport.setPointerCapture(e.pointerId); } catch {}
    }
    if (e.timeStamp > p.time && e.clientX !== p.prev) {
      p.speed = (e.clientX - p.prev) / (e.timeStamp - p.time);
      p.prev = e.clientX;
      p.time = e.timeStamp;
    }
    p.dir = Math.sign(dx) * (rtl() ? 1 : -1);
    p.offset = Math.max(-1, Math.min(1, dx / innerWidth));
    if (motion()) o.drag(p.dir, p.offset);
  }
  window.addEventListener('pointermove', move, { signal });
  window.addEventListener('pointercancel', cancel, { signal });
  window.addEventListener('pointerup', e => {
    if (!press || press.id !== e.pointerId) return;
    move(e);
    const p = press;
    press = null;
    if (!p?.drag) return;
    const dx = e.clientX - p.x;
    const flick = e.timeStamp - p.time < 90 && Math.sign(dx) * p.speed > .5;
    if (!o.busy() && Math.abs(dx) >= (flick ? 24 : Math.min(160, innerWidth * .22))) o.turn(p.dir, p.offset);
    else o.drag(0, 0);
  }, { signal });
  viewport.addEventListener('click', e => {
    if (suppress || o.usedWheel()) { suppress = false; e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true, signal });
  function activate(dir) {
    if (dir) o.turn(dir, 0);
    else o.toggle();
  }
  viewport.addEventListener('click', e => {
    if (e.defaultPrevented || e.target.closest(controls) || o.busy() || e.ctrlKey || e.button !== 0) return;
    const [l, r] = columns();
    const x = e.clientX < l ? 0 : e.clientX < r ? 1 : 2;
    const dir = map().find(a => a.contains(x, e.clientY * 3 / innerHeight))?.dir;
    activate(dir);
  }, { signal });
  return { values, save, rtl, direction, activate, slide, sync, cancel, watch, refresh, open(saved) {
    const fallback = (saved.readerNavDirection || saved.readerDirection) === 'rtl' ? 'horizontal' : 'none';
    prefs = { readerTapOverlay: saved.readerTapOverlay };
    for (const k of ['readerTapPages', 'readerTapStrip']) prefs[k] = { invert: fallback, ...saved[k] };
    sync();
    if (values().tapOverlay) show();
  } };
}
