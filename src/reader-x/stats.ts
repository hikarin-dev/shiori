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
  el.append(head, table);
  return el;
}

// Shown or not, and kept so on this device.
export function showStats(on: boolean, onClose: () => void) {
  try { localStorage.setItem(KEY, String(on)); } catch {}
  if (on && !panel) {
    panel = build(onClose);
    document.body.appendChild(panel);
    setStat('engine', engineText);
  } else if (!on && panel) {
    panel.remove(); panel = null; cells.clear();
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
