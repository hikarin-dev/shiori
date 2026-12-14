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
  ['gpu', 'stats.gpu'], ['ram', 'stats.ram'], ['decoders', 'stats.decoders'], ['queue', 'stats.queue'],
  ['decodes', 'stats.decodes'], ['drops', 'stats.drops'], ['upload', 'stats.upload'], ['reads', 'stats.reads'],
  ['camera', 'stats.camera'],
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
  for (const [field, label] of ROWS) {
    const dt = document.createElement('dt'); dt.textContent = t(label);
    const dd = document.createElement('dd');
    const text = document.createTextNode('–');
    dd.appendChild(text); cells.set(field, text);
    table.append(dt, dd);
  }
  graph = document.createElement('canvas');
  graph.className = 'rx-stats-graphs';
  graph.setAttribute('aria-hidden', 'true');   // (the figures above say it in words)
  el.append(head, table, graph);
  return el;
}

// ── The graphs: the last GRAPH_S seconds of some rows, as a video site's stats draw them; one small chart each, its
// own scale from 0, drawn on the panel's one canvas at each report (four a second), never on the pages' canvas.
// A dashed line is a reference: a frame's time at 60 a second, the GPU pages' budget. Colours are the look's own:
// the accent for a series, the muted text for a second one and for references, the border for the baseline. ──
const GRAPH_S = 10, PER_S = 4, ROW_H = 30, LABEL_H = 13, GAP = 6;
export type GraphSample = { fps: number; p95: number; painted: number; passed: number; decodes: number; uploadMs: number; gpuMB: number; gpuBudgetMB: number };
type Chart = { label: string; value: (s: GraphSample) => string; lines: ((s: GraphSample) => number)[]; ref?: (s: GraphSample) => number };
let graph: HTMLCanvasElement | null = null;
const history: GraphSample[] = [];
const CHARTS: Chart[] = [
  { label: 'stats.fps', value: (s) => `${s.fps}`, lines: [(s) => s.fps] },
  { label: 'stats.frame', value: (s) => `${s.p95.toFixed(1)} ms`, lines: [(s) => s.p95], ref: () => 1000 / 60 },
  { label: 'stats.painted', value: (s) => `${s.painted} / ${s.passed}`, lines: [(s) => s.painted, (s) => s.passed] },
  { label: 'stats.decodes', value: (s) => `${s.decodes}/s`, lines: [(s) => s.decodes] },
  { label: 'stats.upload', value: (s) => `${s.uploadMs} ms`, lines: [(s) => s.uploadMs] },
  { label: 'stats.gpu', value: (s) => `${Math.round(s.gpuMB)} / ${Math.round(s.gpuBudgetMB)} MB`, lines: [(s) => s.gpuMB], ref: (s) => s.gpuBudgetMB },
];
export function graphSample(s: GraphSample) {
  history.push(s);
  if (history.length > GRAPH_S * PER_S) history.shift();
  if (graph) drawGraphs();
}
function drawGraphs() {
  const c = graph!, css = getComputedStyle(c), dpr = devicePixelRatio || 1;
  const w = c.clientWidth || 300, h = CHARTS.length * (LABEL_H + ROW_H + GAP);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = `${h}px`; }
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const ink = css.getPropertyValue('--popover-foreground').trim() || '#ddd', muted = css.getPropertyValue('--muted-foreground').trim() || '#999';
  const accent = css.getPropertyValue('--primary').trim() || '#e25', base = css.getPropertyValue('--border').trim() || '#555';
  g.font = `10px ${css.fontFamily}`;
  g.textBaseline = 'alphabetic';
  const last = history[history.length - 1], n = GRAPH_S * PER_S;
  CHARTS.forEach((ch, k) => {
    const y0 = k * (LABEL_H + ROW_H + GAP);
    g.fillStyle = muted; g.textAlign = 'left'; g.fillText(t(ch.label), 0, y0 + 10);
    // a second series: a swatch of each colour before the label's end, so neither is told by colour alone
    if (ch.lines.length > 1) {
      const lw = g.measureText(t(ch.label)).width + 6;
      g.fillStyle = accent; g.fillRect(lw, y0 + 5, 8, 2);
      g.fillStyle = muted; g.fillText(t('stats.painted').split(' ').pop()!, lw + 11, y0 + 10);
      const lw2 = lw + 11 + g.measureText(t('stats.painted').split(' ').pop()!).width + 6;
      g.fillStyle = muted; g.fillRect(lw2, y0 + 5, 8, 2);
      g.fillText(t('stats.passed').split(' ').pop()!, lw2 + 11, y0 + 10);
    }
    if (last) { g.fillStyle = ink; g.textAlign = 'right'; g.fillText(ch.value(last), w, y0 + 10); }
    const top = y0 + LABEL_H, foot = top + ROW_H;
    let max = 1;
    for (const s of history) { for (const f of ch.lines) max = Math.max(max, f(s)); if (ch.ref) max = Math.max(max, ch.ref(s)); }
    max *= 1.1;
    const X = (i: number) => w - (history.length - 1 - i) * (w / (n - 1)), Y = (v: number) => foot - Math.min(1, v / max) * ROW_H;
    g.strokeStyle = base; g.lineWidth = 1; g.setLineDash([]);
    g.beginPath(); g.moveTo(0, foot - 0.5); g.lineTo(w, foot - 0.5); g.stroke();
    if (ch.ref && last) {
      g.strokeStyle = muted; g.setLineDash([3, 3]);
      g.beginPath(); history.forEach((s, i) => (i ? g.lineTo(X(i), Y(ch.ref!(s))) : g.moveTo(X(i), Y(ch.ref!(s))))); if (history.length === 1) g.lineTo(0, Y(ch.ref(last))); g.stroke();
      g.setLineDash([]);
    }
    // the second series first, the accent's drawn over it
    [...ch.lines].reverse().forEach((f, j) => {
      g.strokeStyle = j === ch.lines.length - 1 ? accent : muted; g.lineWidth = 2; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath(); history.forEach((s, i) => (i ? g.lineTo(X(i), Y(f(s))) : g.moveTo(X(i), Y(f(s))))); g.stroke();
    });
  });
}

// Shown or not, and kept so on this device.
export function showStats(on: boolean, onClose: () => void) {
  try { localStorage.setItem(KEY, String(on)); } catch {}
  if (on && !panel) {
    panel = build(onClose);
    document.body.appendChild(panel);
    setStat('engine', engineText);
  } else if (!on && panel) {
    panel.remove(); panel = null; graph = null; cells.clear(); history.length = 0;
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
