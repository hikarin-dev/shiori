// reader-x/render-worker.ts — engine X's render thread: the reading area's one canvas, handed over by the main
// thread (transferControlToOffscreen), drawn here in a frame loop of its own, so a busy main thread (React, a
// collection, a menu) never costs a frame of the pages. Pages are quads in one world; the strip is a camera
// sliding down it, single and double page a camera on one spread. The main thread sends where the camera is to
// go (cam) and what the view is (view); this thread moves it there (eased where smooth scrolling is on), and
// decides what to decode, upload and keep:
//   - which pages: those the camera will show when a decode begun now is done (its speed times the time a page
//     takes, measured as it goes), nearest first; a page it will have passed by then is skipped;
//   - files: asked of the main thread (which reads the library) ahead of decoding, kept in memory within their
//     budget, so a page let go from the GPU is a decode away, never a read;
//   - decodes: one at a time on each decode thread (decode-worker.ts), never queued there, so the next one
//     is always chosen for where the camera is then;
//   - uploads: a few milliseconds a frame, a page made its shown size on the GPU (gpu.ts);
//   - the GPU's pages within their budget, the farthest from the camera let go first (behind before ahead).
// Running out of budget, a failed allocation or a lost device shrinks what is kept, never stops the pages:
// a page without its picture shows the reader's card colour, as the current engine's does.
import { webgpu, webgl2, type Backend, type Tex, type Quad } from './gpu';
import { strip, rowAt, spreads, spreadBoxes, pageBox, room, type View, type Dim, type Strip } from './layout';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown, t?: Transferable[]): void;
  requestAnimationFrame(fn: (t: number) => void): number;
};
const post = (m: unknown) => scope.postMessage(m);

type Page = { tex: Tex | null; busy: boolean; blob: Blob | null; asked: boolean; used: number };
type Port = { port: MessagePort; job: { id: number; i: number; tw: number; th: number; at: number; blobMs: number } | null };
type Done = { i: number; image: { close(): void }; w: number; h: number; tw: number; th: number };

let be: Backend | null = null;
let canvas: OffscreenCanvas;
let view: View;
let dpr = 1, count = 0, dims: (Dim | undefined)[] = [];
let ground = [0, 0, 0], card = [0.2, 0.2, 0.2], dim = 0;
let S: Strip | null = null, SP: number[][] = [];
let P: Page[] = [];
const ports: Port[] = [];
const uploads: Done[] = [];
let texBudget = 0, texBytes = 0, fileBudget = 0, fileBytes = 0, budgetShare = 1;
let probe = false, stopped = false, hidden = false;
// The camera: strip, a world y; page modes, a spread and a y within it. `t*`: where it is going.
const cam = { y: 0, ty: 0, s: 0, smooth: false };
// How fast it moves (strip: px a second; page modes: spreads a second), signed, and when it last moved.
let vel = 0, lastMove = 0;
const track: [number, number][] = [];   // [when, where] of the camera's recent moves
// What a page takes from its decode beginning to its picture on the GPU (ms), as measured.
let latency = 90;
// a file's read, ms, from asked to here (the main thread reads a few at a time, in the order asked)
let fileLat = 60;
const askedAt = new Map<number, number>();
let jobId = 0, losses = 0;
let avgFile = 2e6;   // a page's file, bytes, as they come

// ── The world ──
function relayout() {
  S = view.mode === 'strip' ? strip(view, dims) : null;
  SP = view.mode === 'strip' ? [] : spreads(view, count);
}
// The size a page's picture is kept at: its box in device pixels, never more than the page itself.
function target(i: number) {
  const b = pageBox(view, dims[i]);
  let tw = Math.max(1, Math.round(b.w * dpr)), th = Math.max(1, Math.round(b.h * dpr));
  const d = dims[i];
  if (d && (tw > d.w || th > d.h)) { tw = d.w; th = d.h; }
  const k = be ? Math.min(1, be.maxDim / Math.max(tw, th)) : 1;
  return { tw: Math.max(1, Math.floor(tw * k)), th: Math.max(1, Math.floor(th * k)) };
}
const sharp = (i: number) => { const t = P[i]?.tex; if (!t) return false; const g = target(i); return Math.abs(t.w - g.tw) <= 1 && Math.abs(t.h - g.th) <= 1; };

// The pages on screen with the camera at (y, s): their quads in device pixels.
function onScreen(y: number, s: number): Quad[] & { idx?: number[] } {
  const out: Quad[] = [];
  const top = view.top, H = view.vh;
  const px = (v: number) => Math.round(v * dpr);
  if (S) {
    if (!count) return out;
    for (let i = rowAt(S, Math.max(0, y - top)); i < count; i++) {
      const sy = top + S.y[i] - y;
      if (sy >= H) break;
      if (sy + S.h[i] <= 0) continue;
      const x0 = px((view.vw - S.w[i]) / 2), y0 = px(sy);
      out.push({ x: x0, y: y0, w: px((view.vw + S.w[i]) / 2) - x0, h: px(sy + S.h[i]) - y0, tex: P[i].tex, i } as Quad & { i: number });
    }
    return out;
  }
  const sp = SP[Math.max(0, Math.min(SP.length - 1, s))];
  if (!sp) return out;
  const { boxes } = spreadBoxes(view, sp, dims);
  for (const b of boxes) {
    const x0 = px(b.x), y0 = px(top + b.y - y);
    out.push({ x: x0, y: y0, w: px(b.x + b.w) - x0, h: px(top + b.y - y + b.h) - y0, tex: P[b.i].tex, i: b.i } as Quad & { i: number });
  }
  return out;
}
const idxOf = (q: Quad) => (q as Quad & { i: number }).i;

// ── What to read, decode and keep, nearest first ──
// Strip: the rows on screen where the camera will be once a decode begun now is done, then on ahead; at rest,
// those on screen, four ahead, two behind. Page modes: the same in spreads.
const AHEAD = 6, BEHIND = 2, FILES_AHEAD = 24, FILES_BEHIND = 4;
function wanted(): { order: number[]; files: number[] } {
  const order: number[] = [], files: number[] = [];
  const seen = new Set<number>();
  const add = (i: number, list: number[]) => { if (i >= 0 && i < count && !seen.has(i)) { seen.add(i); list.push(i); } };
  const moving = performance.now() - lastMove < 200 && Math.abs(vel) > 0;
  const dir = vel < 0 ? -1 : 1;
  if (S) {
    const rm = room(view);
    const lead = moving ? vel * latency / 1000 : 0;
    const max = Math.max(0, S.total - rm);
    const at = Math.max(0, Math.min(max, cam.ty + lead));
    // files from where the camera will be once a file asked now is read and decoded: rows passed before then are
    // not read at all
    const atF = Math.max(0, Math.min(max, cam.ty + (moving ? vel * (latency + fileLat) / 1000 : 0)));
    const firstF = rowAt(S, atF);
    let lastF = firstF;
    while (lastF + 1 < count && S.y[lastF + 1] < atF + rm) lastF++;
    const first = rowAt(S, at), mid = rowAt(S, at + rm / 2);
    let last = first;
    while (last + 1 < count && S.y[last + 1] < at + rm) last++;
    // on screen at `at`, middle out
    for (let d = 0; first + d <= last || mid - d >= first; d++) { if (mid + d <= last) add(mid + d, order); if (mid - d >= first) add(mid - d, order); }
    if (dir > 0) { for (let k = 1; k <= AHEAD; k++) add(last + k, order); if (!moving) for (let k = 1; k <= BEHIND; k++) add(first - k, order); }
    else { for (let k = 1; k <= AHEAD; k++) add(first - k, order); if (!moving) for (let k = 1; k <= BEHIND; k++) add(last + k, order); }
    if (moving) { for (let k = 1; k <= FILES_AHEAD; k++) add(dir > 0 ? lastF + k : firstF - k, order); }
    seen.clear();
    if (moving) for (let i = firstF; i <= lastF; i++) add(i, files);
    for (const i of order) add(i, files);
    for (let k = 1; k <= FILES_AHEAD; k++) add(dir > 0 ? last + k : first - k, files);
    for (let k = 1; k <= FILES_BEHIND; k++) add(dir > 0 ? first - k : last + k, files);
    if (moving) for (let i = files.length - 1; i >= 0; i--) if (dir > 0 ? files[i] < firstF : files[i] > lastF) if (!P[files[i]].blob) files.splice(i, 1);
  } else {
    const lead = moving ? Math.abs(vel) * latency / 1000 : 0;
    const s = Math.max(0, Math.min(SP.length - 1, cam.s + (lead >= 1 ? dir * Math.ceil(lead) : 0)));
    const spread = (k: number) => SP[k] || [];
    // turning faster than spreads can be decoded, or than a spread a frame, only one spread in `stride` can show:
    // those are decoded, at fixed places (multiples of the stride) so the list holds still as the camera moves
    const len = SP[cam.s]?.length || 1;
    const stride = moving ? Math.max(perFrame(), Math.ceil(Math.abs(vel) * len * latency / 1000 / Math.max(1, ports.length))) : 1;
    const snap = (k: number) => (dir > 0 ? Math.ceil(k / stride) : Math.floor(k / stride)) * stride;
    // (the first and last spreads stand for the places past the ends: a gallery's end is where a fast turn stops)
    const at = (from: number, k: number) => Math.max(0, Math.min(SP.length - 1, snap(from) + dir * k * stride));
    for (const i of spread(s)) add(i, order);
    // ahead: at rest a few spreads; turning, enough to keep every decode thread busy (a page shows for less than a
    // frame at the owner's speeds: the more pages ahead are ready, the more frames show one)
    const ahead = moving ? Math.max(3, Math.ceil(ports.length * 2 / (SP[s]?.length || 1))) : view.mode === 'double' ? 2 : 3;
    const n = spread(s).length || 1;
    // files from the spread the camera will be on once a file asked now is read and decoded: spreads passed before
    // then are not read at all
    const leadF = moving ? Math.abs(vel) * (latency + fileLat) / 1000 : 0;
    const sF = Math.max(0, Math.min(SP.length - 1, cam.s + (leadF >= 1 ? dir * Math.ceil(leadF) : 0)));
    const spanF = Math.ceil(FILES_AHEAD / n);
    for (let k = 1; k <= ahead; k++) for (const i of spread(at(s, k))) add(i, order);
    if (moving) for (let k = 0; k <= spanF; k++) for (const i of spread(at(sF, k))) add(i, order);
    if (!moving) for (let k = 1; k <= BEHIND; k++) for (const i of spread(s - dir * k)) add(i, order);
    seen.clear();
    if (moving) for (let k = 0; k <= spanF; k++) for (const i of spread(at(sF, k))) add(i, files);
    else {
      for (const i of order) add(i, files);
      for (let k = 1; k <= spanF; k++) for (const i of spread(s + dir * k)) add(i, files);
      for (let k = 1; k <= Math.ceil(FILES_BEHIND / n); k++) for (const i of spread(s - dir * k)) add(i, files);
    }
  }
  // no more files asked for than their budget holds (a file asked, kept, let go and asked again is a read wasted)
  const fit = Math.max(8, Math.floor(fileBudget * budgetShare * 0.85 / avgFile));
  return { order, files: files.slice(0, fit) };
}

// Spreads passed a frame, turning (1 at rest or slower than a spread a frame).
let frameMs = 16.7;
const perFrame = () => Math.max(1, Math.floor(Math.abs(vel) * frameMs / 1000));
// The spread a frame shows (the current engine's rule, reader-spec §3): a cold spread keeps the one before it on
// screen while turning, and each spread that comes ready on the way to the camera's shows; the counter keeps the
// camera's. At rest (HOLD_MS after the last turn) or after a long jump the camera's own shows, its placeholders
// until its pages are in.
const HOLD_MS = 300, HOLD_SPREADS = 64;
let shownS = -1;
function shownSpread(): number {
  if (S) return cam.s;
  const ready = (k: number) => !!SP[k] && SP[k].every((i) => P[i].tex);
  if (ready(cam.s) || shownS < 0 || !ready(shownS) || Math.abs(cam.s - shownS) > HOLD_SPREADS
    || performance.now() - lastMove > HOLD_MS) return cam.s;
  const dir = Math.sign(cam.s - shownS);
  for (let k = cam.s; k !== shownS; k -= dir) if (ready(k)) return k;
  return shownS;
}

let lastWant = '';
function schedule() {
  if (!be || !count) return;
  const { order, files } = wanted();
  // files: ask for those not held, in order (the main thread drops what it no longer finds asked)
  const ask = files.filter((i) => !P[i].blob);
  const key = ask.join(',');
  if (key !== lastWant) { lastWant = key; post({ type: 'want', list: ask }); }
  const now = performance.now();
  for (const i of askedAt.keys()) if (!ask.includes(i)) askedAt.delete(i);   // let go by the main thread
  for (const i of ask) { if (!askedAt.has(i)) askedAt.set(i, now); P[i].asked = true; }
  // decodes: each free thread takes the nearest page that needs one and whose file is in
  for (const port of ports) {
    if (port.job) continue;
    const i = order.find((k) => !P[k].busy && P[k].blob && !sharp(k) && !uploads.some((u) => u.i === k));
    if (i === undefined) break;
    const { tw, th } = target(i);
    P[i].busy = true;
    port.job = { id: ++jobId, i, tw, th, at: performance.now(), blobMs: 0 };
    port.port.postMessage({ id: jobId, blob: P[i].blob, tw, th, maxDim: be.maxDim });
  }
  keepWithin(order, files);
}

// ── Budgets ──
function distance(i: number) {
  const here = S ? rowAt(S, cam.y) : (SP[cam.s]?.[0] ?? 0);
  const d = i - here;
  return (vel < 0 ? -d : d) < 0 ? Math.abs(d) * 2 : Math.abs(d);   // behind counts double
}
function keepWithin(order: number[], files: number[]) {
  const shown = new Set([...onScreen(cam.y, cam.s), ...(shownS >= 0 ? onScreen(cam.y, shownS) : [])].map(idxOf));
  if (texBytes > texBudget * budgetShare) {
    const keep = new Set([...shown, ...order.slice(0, 4)]);
    const held = P.map((_, i) => i).filter((i) => P[i].tex && !keep.has(i)).sort((a, b) => distance(b) - distance(a));
    for (const i of held) { if (texBytes <= texBudget * budgetShare) break; drop(i); }
  }
  if (fileBytes > fileBudget * budgetShare) {
    const keep = new Set(files.slice(0, 8));
    const held = P.map((_, i) => i).filter((i) => P[i].blob && !keep.has(i) && !P[i].busy).sort((a, b) => distance(b) - distance(a));
    for (const i of held) { if (fileBytes <= fileBudget * budgetShare) break; fileBytes -= P[i].blob!.size; P[i].blob = null; P[i].asked = false; }
  }
}
function drop(i: number) {
  const t = P[i].tex;
  if (!t) return;
  P[i].tex = null; texBytes -= t.bytes;
  be?.free(t);
}

// ── Decoded pages, put on the GPU a few at a time ──
const UPLOAD_MS = 6;
async function uploadSome() {
  if (!be || !uploads.length) return;
  const t0 = performance.now();
  // on screen now first (a page decoded for where the camera was going may be on screen by now), then as wanted
  const rank = new Map<number, number>();
  for (const i of [...onScreen(cam.y, cam.s).map(idxOf), ...wanted().order]) if (!rank.has(i)) rank.set(i, rank.size);
  uploads.sort((a, b) => (rank.get(a.i) ?? 1e9) - (rank.get(b.i) ?? 1e9));
  while (uploads.length && (performance.now() - t0 < UPLOAD_MS || performance.now() === t0)) {
    const u = uploads.shift()!;
    const g = target(u.i);
    // passed, or no longer wanted at this size: not worth the upload
    if (!rank.has(u.i) || g.tw !== u.tw || g.th !== u.th) { u.image.close(); continue; }
    let tex: Tex;
    try {
      const pr = be.upload(u.image, u.w, u.h, u.tw, u.th);
      u.image.close();
      tex = await pr;
    } catch (err) {
      u.image.close();
      if (/memory/i.test(String((err as Error)?.message))) shrink();
      continue;
    }
    if (stopped) { be?.free(tex); return; }
    drop(u.i);
    P[u.i].tex = tex; texBytes += tex.bytes; P[u.i].used = performance.now();
    dirty = true;
  }
}
// Out of memory: keep three quarters of what was kept, at once.
function shrink() {
  budgetShare = Math.max(0.1, budgetShare * 0.75);
  const w = wanted();
  keepWithin(w.order, w.files);
}

// ── Decode threads ──
function onDecoded(port: Port, m: { id: number; ok: boolean; image?: { close(): void }; w: number; h: number; ow?: number; oh?: number; ms: number }) {
  const job = port.job;
  port.job = null;
  if (!job || job.id !== m.id) { m.image?.close(); return; }
  P[job.i].busy = false;
  if (!m.ok || !m.image) { kick(); return; }
  if (stopped) { m.image.close(); return; }
  // what a page takes, decode to picture: an average leaning on the latest
  latency = latency * 0.8 + (performance.now() - job.at + 8) * 0.2;
  if (!dims[job.i] && m.ow && m.oh) post({ type: 'dims', i: job.i, w: m.ow, h: m.oh });
  uploads.push({ i: job.i, image: m.image, w: m.w, h: m.h, tw: job.tw, th: job.th });
  kick();
}

// ── The frame loop: runs while something moves or is on its way, then sleeps until told otherwise ──
let raf = 0, last = 0, dirty = true, uploading = false;
let logBuf: number[] = [], lastLog = 0, lastLoaded = '';
function kick() { if (!raf && !stopped) raf = scope.requestAnimationFrame(frame); }
function frame(t: number) {
  raf = 0;
  if (stopped || !be) return;
  const dt = last ? Math.min(100, t - last) : 16;
  last = t;
  frameMs = frameMs * 0.9 + Math.max(4, Math.min(50, dt)) * 0.1;
  if (cam.y !== cam.ty) {
    if (cam.smooth) { cam.y += (cam.ty - cam.y) * (1 - Math.exp(-dt / 60)); if (Math.abs(cam.ty - cam.y) < 0.5) cam.y = cam.ty; }
    else cam.y = cam.ty;
    dirty = true;
  }
  if (performance.now() - lastMove > 200 && vel) { vel = 0; }
  schedule();
  if (!uploading && uploads.length) { uploading = true; uploadSome().finally(() => { uploading = false; kick(); }); }
  const ss = shownSpread();
  if (ss !== shownS) { shownS = ss; dirty = true; }
  const quads = onScreen(cam.y, ss);
  if (dirty) { be.draw(ground, card, quads, dim); dirty = false; }
  if (probe) {
    logBuf.push(performance.timeOrigin + performance.now(), quads.length);
    for (const q of quads) { const i = idxOf(q); logBuf.push(i, q.tex ? (sharp(i) ? 2 : 1) : 0); }
    if (t - lastLog > 250) { post({ type: 'log', buf: logBuf }); logBuf = []; lastLog = t; }
  }
  // the pages that would show at once (for the bar's debug view)
  if (t - lastLoadedAt > 120) {
    lastLoadedAt = t;
    const loaded = P.map((p, i) => (p.tex && sharp(i) ? i : -1)).filter((i) => i >= 0).join(',');
    if (loaded !== lastLoaded) { lastLoaded = loaded; post({ type: 'loaded', list: loaded }); }
  }
  const busy = ports.some((p) => p.job) || uploads.length || uploading;
  if (cam.y !== cam.ty || busy || dirty || vel || (!S && shownS !== cam.s) || (probe && logBuf.length)) kick();
}
let lastLoadedAt = 0;

// ── Device loss: a new device, every picture decoded again; three losses in a row and the reader hands over ──
async function start(): Promise<boolean> {
  be = (await webgpu(canvas).catch(() => null)) || (() => { try { return webgl2(canvas); } catch { return null; } })();
  if (!be) return false;
  be.resize(Math.round(view.vw * dpr), Math.round(view.vh * dpr));
  be.onLost(() => {
    for (const p of P) p.tex = null;
    texBytes = 0; uploads.splice(0).forEach((u) => u.image.close());
    be = null;
    if (++losses > 3) { post({ type: 'lost' }); return; }
    start().then((ok) => { if (!ok) post({ type: 'lost' }); else { dirty = true; kick(); } });
  });
  return true;
}

scope.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  switch (m.type) {
    case 'init': {
      canvas = m.canvas; view = m.view; dpr = m.dpr; count = m.count; dims = m.dims.map((d: Dim | null) => d || undefined);
      ground = m.ground; card = m.card; texBudget = m.textureBytes; fileBudget = m.fileBytes; probe = !!m.probe;
      P = Array.from({ length: count }, () => ({ tex: null, busy: false, blob: null, asked: false, used: 0 }));
      for (const port of m.ports as MessagePort[]) {
        const p: Port = { port, job: null };
        port.onmessage = (ev) => onDecoded(p, ev.data);
        ports.push(p);
      }
      cam.y = cam.ty = m.cam.y; cam.s = m.cam.s;
      relayout();
      const ok = await start();
      post(ok ? { type: 'ready', backend: be!.kind, maxDim: be!.maxDim } : { type: 'fail' });
      if (ok) kick();
      break;
    }
    case 'view': {
      const resized = m.view.vw !== view.vw || m.view.vh !== view.vh || m.dpr !== dpr;
      view = m.view; dpr = m.dpr;
      if (resized) be?.resize(Math.round(view.vw * dpr), Math.round(view.vh * dpr));
      relayout(); dirty = true; kick();
      break;
    }
    case 'cam': {
      const now = performance.now();
      // speed (strip px a second; page modes spreads a second): over the last quarter second of moves, so input
      // arriving in bursts (several events a frame) reads as the pace it keeps, not as the burst's
      const pos = S ? m.ty : m.s, step = pos - (S ? cam.ty : cam.s);
      if (step) {
        if (now - lastMove > 200) track.length = 0;
        track.push([now, S ? cam.ty : cam.s]);
        while (track.length > 1 && now - track[0][0] > 250) track.shift();
        const [t0, p0] = track[0], span = now - t0;
        vel = span >= 30 ? (pos - p0) / span * 1000 : Math.sign(step) * Math.max(Math.abs(vel), Math.abs(step) / 16 * 1000);
        lastMove = now;
      }
      cam.ty = m.ty; cam.smooth = !!m.smooth;
      if (m.s !== cam.s) { cam.s = m.s; cam.y = m.ty; }
      if (!m.smooth) cam.y = m.ty;
      dirty = true; kick();
      break;
    }
    case 'file': {
      const p = P[m.i];
      if (!p) break;
      p.asked = false;
      const at = askedAt.get(m.i);
      if (at !== undefined) { askedAt.delete(m.i); if (m.blob) fileLat = fileLat * 0.8 + (performance.now() - at) * 0.2; }
      if (m.blob && !p.blob) { p.blob = m.blob; fileBytes += m.blob.size; avgFile = avgFile * 0.9 + m.blob.size * 0.1; }
      kick();
      break;
    }
    case 'dims': {
      dims[m.i] = { w: m.w, h: m.h };
      relayout(); dirty = true; kick();
      break;
    }
    case 'dim': dim = m.value; dirty = true; kick(); break;
    case 'hidden': {
      hidden = m.hidden;
      // hidden: only what is on screen kept, on the GPU and in memory
      budgetShare = hidden ? 0.01 : 1;
      if (hidden) { const w = wanted(); keepWithin(w.order.slice(0, 2), w.files.slice(0, 2)); }
      else { dirty = true; kick(); }
      break;
    }
    case 'probe': probe = !!m.on; break;
    case 'dump': post({ type: 'dump', state: { cam: { ...cam }, vel, latency, fileLat, texBytes, fileBytes, budgetShare, uploads: uploads.length, jobs: ports.map((p) => p.job && p.job.i),
      tex: P.map((p, i) => (p.tex ? i : -1)).filter((i) => i >= 0), blobs: P.map((p, i) => (p.blob ? i : -1)).filter((i) => i >= 0), want: wanted(), backend: be?.kind } }); break;
    case 'stop': {
      stopped = true;
      for (const u of uploads.splice(0)) u.image.close();
      for (let i = 0; i < P.length; i++) drop(i);
      be?.destroy();
      post({ type: 'stopped' });
      break;
    }
  }
};
