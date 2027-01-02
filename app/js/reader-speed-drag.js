// reader-speed-drag.js — a play button plays or pauses on a press, and sets the auto-play speed when dragged, the
// way a number is scrubbed in an image editor: up or right faster, down or left slower, 2 px/s a pixel (10 with
// Shift), saved when the drag ends. While it's dragged, its tip gives way to a readout of its own (the speed tip):
// a bar for where the speed sits in its range, the value beside it, staying where it opened as the drag began. A
// drag that reaches the screen's edge goes on by itself: while the cursor rests against the edge, the speed keeps
// moving the way that edge pushes it (right or top faster, left or bottom slower) until the cursor leaves it. A
// page can't move the cursor back, and locking the pointer to keep counting its movement makes the browser show a
// note on getting the cursor back (reader spec §12, §13). Both reader engines wire their play buttons with it.
const SPEED_DRAG_PX = 4;      // how far a press moves before it's a drag
const SPEED_EDGE_RATE = 300;  // px/s each second while held against the screen's edge (×3 with Shift)
export const SPEED_MIN = 20, SPEED_MAX = 1000;

// Auto-play has one speed (readerAutoScrollSpeed, 20–1000 px/s). The strip scrolls at it; single and double take
// it as seconds a page, converted from its range to theirs, so it never falls outside them: 60 s to 1 s a page,
// 120 s to 2 s a spread (a spread has its two pages' time). The conversion is straight, so the slider moves the
// seconds evenly: the default 150 px/s is about 52 s a page.
const AUTO_PAGE_SECONDS = { single: [60, 1], double: [120, 2] };   // slowest, fastest
export function autoPageSeconds(speed, mode) {
  const [slow, fast] = AUTO_PAGE_SECONDS[mode] || AUTO_PAGE_SECONDS.single;
  return slow + (speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN) * (fast - slow);
}
// The speed as the reader shows it: px/s in the strip, seconds a page in single/double.
export const speedLabel = (speed, mode) => (mode === 'strip' || mode === 'double-strip' ? `${speed} px/s` : `${autoPageSeconds(speed, mode).toFixed(1)} s/page`);

// The readout: one for the document, made on first use. `own` keeps it with whoever made it (removed on stop).
let speedTip = null;
function tipEl(own) {
  if (speedTip?.isConnected) return speedTip;
  speedTip = document.createElement('div');
  speedTip.className = 'speed-tip';
  speedTip.innerHTML = '<span class="speed-tip-bar"><span class="speed-tip-fill"></span></span><span class="speed-tip-value"></span>';
  document.body.appendChild(speedTip);
  own?.(speedTip);
  return speedTip;
}
function syncTip(el, value, label) {
  el.querySelector('.speed-tip-fill').style.width = `${(value - SPEED_MIN) / (SPEED_MAX - SPEED_MIN) * 100}%`;
  el.querySelector('.speed-tip-value').textContent = label();
}
// Beside the cursor and inside the window, as the tooltip sits (tooltip.js).
function placeTip(el, x, y) {
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.max(10, Math.min(vw - w - 10, x + 14));
  let top = y + 16;
  if (top + h > vh - 10) top = y - h - 8;
  el.style.left = `${left}px`;
  el.style.top = `${Math.max(10, top)}px`;
}
// Which way the screen's edge under the cursor pushes the speed: 1 at the right or top edge, −1 at the left or
// bottom, 0 off them. Only on the edge itself: a cursor gone on to another screen keeps moving and needs no push.
function edgePush(e) {
  const s = window.screen, left = s.availLeft ?? 0, top = s.availTop ?? 0;
  const on = (v, edge) => Math.abs(v - edge) <= 1;
  return (on(e.screenX, left + s.width - 1) ? 1 : 0) + (on(e.screenY, top) ? 1 : 0)
    - (on(e.screenX, left) ? 1 : 0) - (on(e.screenY, top + s.height - 1) ? 1 : 0);
}

// `speed()`: the speed now; `set(value, persist)`: a new speed (persist: the drag ended, save it); `label()`: the
// speed as the readout says it; `toggle()`: a press without a drag; `dragging(on)`: a drag began or ended (the
// play buttons' tips step aside meanwhile); `own(el)`: the readout made, for its maker to remove.
/** @param {HTMLElement} btn @param {{ speed: () => number, set: (value: number, persist: boolean) => void, label: () => string,
 *   toggle: (e?: MouseEvent) => void, dragging?: (on: boolean) => void, own?: ((el: HTMLElement) => void) | null, signal?: AbortSignal }} o */
export function wireSpeedDrag(btn, { speed, set, label, toggle, dragging = () => {}, own = null, signal }) {
  let drag = null, dragged = false;
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || btn.disabled) return;
    drag = { id: e.pointerId, value: speed(), travel: 0, moved: false, push: 0, shift: false, pushRaf: 0, pushAt: 0 };
    dragged = false;
    btn.setPointerCapture(e.pointerId);
  }, { signal });
  // Held against the edge, no more moves arrive: the speed goes on a frame at a time.
  const pushFrame = (now) => {
    drag.pushRaf = 0;
    if (!drag.push) return;
    const dt = drag.pushAt ? Math.min(100, Math.max(0, now - drag.pushAt)) : 1000 / 60;
    drag.pushAt = now;
    drag.value = Math.max(SPEED_MIN, Math.min(SPEED_MAX, drag.value + drag.push * SPEED_EDGE_RATE * (drag.shift ? 3 : 1) * dt / 1000));
    set(drag.value, false);
    syncTip(tipEl(own), speed(), label);
    drag.pushRaf = requestAnimationFrame(pushFrame);
  };
  btn.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.value = Math.max(SPEED_MIN, Math.min(SPEED_MAX, drag.value + (e.movementX - e.movementY) * (e.shiftKey ? 10 : 2)));
    drag.travel += Math.abs(e.movementX) + Math.abs(e.movementY);
    if (!drag.moved && drag.travel < SPEED_DRAG_PX) return;
    const el = tipEl(own);
    if (!drag.moved) dragging(true);   // (before the speed: it takes the tip off the play buttons meanwhile)
    set(drag.value, false);
    syncTip(el, speed(), label);
    if (!drag.moved) {   // the readout opens where the cursor is now, and stays there
      drag.moved = true;
      btn.classList.add('speed-dragging');
      el.classList.add('show');
      placeTip(el, e.clientX, e.clientY);
    }
    drag.push = edgePush(e);
    drag.shift = e.shiftKey;
    if (drag.push && !drag.pushRaf) { drag.pushAt = 0; drag.pushRaf = requestAnimationFrame(pushFrame); }
  }, { signal });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    cancelAnimationFrame(drag.pushRaf);
    if (drag.moved) {
      dragged = true;
      set(speed(), true);
      tipEl(own).classList.remove('show');
      btn.classList.remove('speed-dragging');
      dragging(false);   // the tips come back
    }
    drag = null;
  };
  btn.addEventListener('pointerup', end, { signal });
  btn.addEventListener('pointercancel', end, { signal });
  btn.addEventListener('click', (e) => {
    if (dragged) { dragged = false; e.stopImmediatePropagation(); return; }   // that press set the speed
    toggle(e);
  }, { signal });
}
