// reader-x/stats.ts — "Stats for nerds" (the owner, 2026-12-14, as a video site has them): a small see-through panel
// over the pages, opened from the page menu or the Y key while the experimental engine is turned on, off by default,
// kept on this device. Which engine draws the pages (and why the reader's own, where the experimental one handed
// over), then what the experimental engine's render thread reports four times a second (render-worker.ts `stats`):
// frames, pages painted and passed, decodes, uploads, memory against its budgets, reads, the camera. Each value is a
// text node changed in place, at most four times a second: never a cause of slow frames.
import { t } from '@lib/i18n.js';

const KEY = 'shiori:readerStats';
export const statsShown = () => { try { return localStorage.getItem(KEY) === 'true'; } catch { return false; } };

// The rows, in order: each a label's key and the field it shows.
const ROWS = [
  ['engine', 'stats.engine'], ['renderer', 'stats.renderer'], ['fps', 'stats.fps'], ['frame', 'stats.frame'], ['slow', 'stats.slow'],
  ['painted', 'stats.painted'], ['passed', 'stats.passed'], ['grey', 'stats.grey'], ['page', 'stats.page'],
  ['gpu', 'stats.gpu'], ['gpu_text', 'stats.gpu_text'], ['ram', 'stats.ram'], ['decoders', 'stats.decoders'], ['queue', 'stats.queue'],
  ['decodes', 'stats.decodes'], ['drops', 'stats.drops'], ['upload', 'stats.upload'], ['reads', 'stats.reads'],
  ['camera', 'stats.camera'], ['changes', 'stats.changes'],
] as const;
export type StatsField = (typeof ROWS)[number][0];

let panel: HTMLElement | null = null;
const cells = new Map<string, Text>();
let engineText = '';

function build(onClose: () => void) {
  const el = document.createElement('div');
  el.className = 'rx-stats';
  el.dataset.readerPart = 'stats';
  const head = document.createElement('div');
  head.className = 'rx-stats-head';
  const title = document.createElement('span');
  title.textContent = t('stats.title');
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'rx-stats-close'; close.textContent = '×';
  close.setAttribute('aria-label', t('stats.close'));
  close.addEventListener('click', onClose);
  head.append(title, close);
  const table = document.createElement('dl');
  sparks.clear();
  for (const [field, label] of ROWS) {
    const dt = document.createElement('dt'); dt.textContent = t(label);
    const dd = document.createElement('dd');
    dd.dataset.field = field;
    const text = document.createTextNode('–');
    dd.appendChild(text); cells.set(field, text);
    // its line of the last seconds beside it, where it has one (aria-hidden: the figure says it in words)
    const spark = SPARKS[field as keyof typeof SPARKS];
    const cell = document.createElement(spark ? 'canvas' : 'span');
    cell.className = 'rx-spark'; cell.setAttribute('aria-hidden', 'true');
    if (spark) sparks.set(field, cell as HTMLCanvasElement);
    table.append(dt, dd, cell);
  }
  el.append(head, table);
  return el;
}

// ── Sparklines: the last GRAPH_S seconds of some rows, each a small line beside its figure as a video site's stats
// draw them, its own scale from 0, drawn on its own small canvas at each report (four a second), never on the pages'
// canvas. A dashed line is a reference: a frame's time at 60 a second, the GPU pages' budget. Colours are the look's
// own: the accent for a series, the muted text for a second one (painted's pages passed) and for references. ──
const GRAPH_S = 10, PER_S = 4;
export type GraphSample = { fps: number; p95: number; painted: number; passed: number; decodes: number; uploadMs: number; gpuMB: number; gpuBudgetMB: number };
type Spark = { lines: ((s: GraphSample) => number)[]; ref?: (s: GraphSample) => number };
const SPARKS: Partial<Record<StatsField, Spark>> = {
  fps: { lines: [(s) => s.fps] },
  frame: { lines: [(s) => s.p95], ref: () => 1000 / 60 },
  painted: { lines: [(s) => s.painted, (s) => s.passed] },
  decodes: { lines: [(s) => s.decodes] },
  upload: { lines: [(s) => s.uploadMs] },
  gpu: { lines: [(s) => s.gpuMB], ref: (s) => s.gpuBudgetMB },
};
const sparks = new Map<string, HTMLCanvasElement>();
const history: GraphSample[] = [];
export function graphSample(s: GraphSample) {
  history.push(s);
  if (history.length > GRAPH_S * PER_S) history.shift();
  if (panel) drawSparks();
}
function drawSparks() {
  const css = getComputedStyle(panel!), dpr = devicePixelRatio || 1;
  const muted = css.getPropertyValue('--muted-foreground').trim() || '#999', accent = css.getPropertyValue('--primary').trim() || '#e25';
  const n = GRAPH_S * PER_S;
  for (const [field, c] of sparks) {
    const sp = SPARKS[field as StatsField]!;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) continue;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    let max = 1;
    for (const s of history) { for (const f of sp.lines) max = Math.max(max, f(s)); if (sp.ref) max = Math.max(max, sp.ref(s)); }
    max *= 1.1;
    const X = (i: number) => w - 1 - (history.length - 1 - i) * ((w - 2) / (n - 1)), Y = (v: number) => h - 1 - Math.min(1, v / max) * (h - 2);
    const line = (f: (s: GraphSample) => number) => { g.beginPath(); history.forEach((s, i) => (i ? g.lineTo(X(i), Y(f(s))) : g.moveTo(X(i), Y(f(s))))); g.stroke(); };
    g.lineWidth = 1; g.lineJoin = 'round';
    if (sp.ref) { g.strokeStyle = muted; g.setLineDash([2, 2]); line(sp.ref); g.setLineDash([]); }
    [...sp.lines].reverse().forEach((f, j) => { g.strokeStyle = j === sp.lines.length - 1 ? accent : muted; g.lineWidth = 1.5; line(f); });
  }
}

// Shown or not, and kept so on this device.
export function showStats(on: boolean, onClose: () => void) {
  try { localStorage.setItem(KEY, String(on)); } catch {}
  if (on && !panel) {
    panel = build(onClose);
    document.body.appendChild(panel);
    setStat('engine', engineText);
  } else if (!on && panel) {
    panel.remove(); panel = null; sparks.clear(); cells.clear(); history.length = 0;
  }
}
export const statsOpen = () => !!panel;

export function setStat(field: StatsField, value: string) {
  if (field === 'engine') engineText = value;
  const c = cells.get(field);
  if (c && c.data !== value) c.data = value;
}
// The rows only the experimental engine fills, cleared when the reader's own draws.
export function clearStats() { for (const [field, c] of cells) if (field !== 'engine') c.data = '–'; }
