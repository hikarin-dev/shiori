// translate-usage.js — what the account translating may still translate (the server's GET /usage),
// and how that is said.
//
// The server keeps the count and refuses what goes past it; this only reads it, so a job can be cut
// to what is left before it is sent, and a page can show what is left and when it starts again. An
// answer is { plan, left, extra, windows: [{ window: 'hour' | 'day' | 'month', limit, used, left,
// resets_in }], pagesPerJob, jobsAtOnce, megapixelsPerPage, live }: null for what has no limit, and
// `resets_in` (seconds) null before a window's first page.

import { serverHeaders } from './capabilities.js';

// The server's answer, or null: one that keeps no count, or can't be reached.
export async function getUsage(serverUrl, settings = {}, { timeoutMs = 4000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${serverUrl}/usage`, { headers: serverHeaders(settings), cache: 'no-store', signal: ctrl.signal });
    const usage = resp.ok ? await resp.json() : null;
    return Array.isArray(usage?.windows) ? usage : null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

// How many pages one translation may have now: Infinity without a limit.
export const pagesAllowed = (usage) => Math.min(usage?.left ?? Infinity, usage?.pagesPerJob ?? Infinity);

// What a page counts as, by its size in pixels: a very large one is as many pages as it would fill.
export function pageWeight(usage, size) {
  const most = usage?.megapixelsPerPage;
  return most && size ? Math.max(1, Math.ceil((size.w * size.h) / (most * 1e6))) : 1;
}

// Which of a job's pages fit what is left, in their order: `weights` a page each, 0 for one that
// needs none. Nothing after the first that doesn't fit, but those that need none.
export function pagesThatFit(usage, weights) {
  let left = pagesAllowed(usage), full = false;
  return weights.map((weight) => {
    if (!weight) return true;
    full ||= weight > left;
    left -= weight;
    return !full;
  });
}

// The window that runs out first; of two as full, the one that takes longer to start again.
export const fullestWindow = (usage) => (usage?.windows || []).reduce((a, b) =>
  (!a || b.left < a.left || (b.left === a.left && (b.resets_in ?? 0) > (a.resets_in ?? 0)) ? b : a), null);

// A time to come: 4:07, 5:12:09, and in days from two days on.
export function countdown(seconds, lang) {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 172800) return new Intl.NumberFormat(lang, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(Math.floor(s / 86400));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

// "42 pages left this hour · resets in 23:10", `ago` seconds after the answer came; '' without a limit.
export function usageLine(usage, { t, count, lang }, ago = 0) {
  const w = fullestWindow(usage);
  if (!w) return '';
  const left = t(`usage.left_${w.window}`, { n: count(usage.left) });
  return w.resets_in == null ? left : `${left} · ${t('usage.resets', { time: countdown(w.resets_in - ago, lang) })}`;
}
