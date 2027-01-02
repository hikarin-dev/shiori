import { percentile } from './reader-coverage.mjs';

// The original is identifiable even when the old lettering is still present.
// Two completed single-page writes exercise replacement and restoration
// without reloading the document or publishing job progress.
export async function swaps({ id, view, rounds, trace }) {
  const api = await import('/app/js/api.js');
  const { storeTranslatedPage, storeStudyPage } = await import('/app/js/translate.js');
  const rendered = view === 'rendered';
  const fields = rendered ? ['studyBg', 'translated'] : ['studyBg'];
  const entries = await Promise.all([1, 3].map(n => api.pages.get(id, n, undefined, fields)));
  const button = document.getElementById(view === 'study' ? 'studySeg' : 'translateSeg');
  const now = () => performance.timeOrigin + performance.now();
  const pause = () => new Promise(resolve => setTimeout(resolve, 500));
  const log = [];
  const method = rendered ? 'putTranslation' : 'putStudy';
  const put = api.derived[method];
  const get = api.pages.get;
  const reads = [];
  let ready;
  if (trace) api.pages.get = async (...args) => {
    const sample = { start: now(), page: args[1], fields: args[3] };
    reads.push(sample);
    try { return await get(...args); }
    finally { sample.end = now(); }
  };
  api.derived[method] = async (...args) => {
    const result = await put(...args);
    ready = now();
    return result;
  };
  try {
    for (let i = 0; i < rounds; i++) {
      for (const off of [true, false]) {
        log.push({ type: off ? 'off' : 'on', off, rendered: !off && rendered, revision: 1, at: now() });
        button.click();
        await pause();
      }
      if (rendered) {
        for (const target of ['study', 'translate']) {
          log.push({ type: target === 'study' ? 'toStudy' : 'toRendered', off: false,
            rendered: target === 'translate', revision: 1, at: now() });
          document.getElementById(target + 'Seg').click();
          if (trace && window.__rx) setTimeout(() => window.__rx.dump(), 400);
          await pause();
          log.at(-1).active = document.getElementById(target + 'Seg').classList.contains('active');
          if (trace) {
            const d = window.__rxDump;
            log.at(-1).diagnostic = { fonts: document.fonts.status, key: window.__rx?.key,
              scenes: d?.scenes, flip: d?.flip, text: d?.need, shown: d?.shows, glyphs: d?.glyphs,
              textures: d?.tex, pictures: d?.picKey, reads: window.__rx?.textPlan.reads };
          }
        }
      }
    }
    // A stored revision invalidates warm variants. Finish measuring
    // the unchanged document before replacing any of its pages.
    for (let i = 0; i < rounds; i++) {
      for (const revision of [3, 1]) {
        const r = entries[revision === 3 ? 1 : 0], job = 'fixture-' + i + '-' + revision;
        ready = null;
        if (rendered) await storeTranslatedPage(id, 1, new Uint8Array(await r.translated.arrayBuffer()), null, { job });
        else {
          await storeTranslatedPage(id, 1, new Uint8Array(), null, { job });
          await storeStudyPage(id, 1, { bg: r.studyBg, page: r.studyPage, bubbles: r.bubbles }, job);
        }
        if (!ready) throw Error('Storage instrumentation was bypassed');
        log.push({ type: 'live', off: false, rendered, revision, at: ready });
        await pause();
        if (trace) log.at(-1).reads = reads.splice(0).filter(r => r.start >= ready);
        if (rendered && revision === 1 && i === rounds - 1) {
          await storeStudyPage(id, 1, { bg: r.studyBg, page: r.studyPage, bubbles: r.bubbles }, job);
          await pause();
        }
      }
    }
  } finally {
    api.derived[method] = put;
    if (trace) api.pages.get = get;
  }
  return log;
}

export function scoreSwaps(log, frames) {
  const results = { off: [], on: [], live: [] };
  const sorted = [...frames].sort((a, b) => a.time - b.time);
  const mixed = sorted.filter(f => f.slots.some(s => s.image &&
    (s.original ? s.hasInk || s.text : s.text && s.image !== s.text)));
  const misses = [];
  let originalFlashes = 0;
  for (const [i, change] of log.entries()) {
    const end = Math.min(log[i + 1]?.at ?? Infinity, change.at + 500);
    if (change.type === 'toStudy' || change.type === 'toRendered') {
      originalFlashes += sorted.filter(f => f.time >= change.at && f.time < end &&
        f.slots.some(s => s.image && s.original)).length;
    }
    const matches = f => f.slots.length && f.slots.every((s, k) =>
      (change.rendered == null || s.rendered === change.rendered) &&
      s.original === change.off && s.image === (k === 0 ? change.revision : k + 1) &&
      (change.off ? !s.hasInk && !s.text : s.text === s.image));
    // If the previous swap never appeared, a retained frame is not a new transition.
    const hit = sorted.find((f, j) => j > 0 && f.time >= change.at && f.time < end &&
      matches(f) && !matches(sorted[j - 1]));
    if (!hit) misses.push(i);
    (results[change.type] ??= []).push(hit ? +(hit.time - change.at).toFixed(2) : null);
  }
  const summary = {};
  for (const [type, times] of Object.entries(results)) {
    const warm = times.slice(type === 'live' ? 2 : 1).filter(t => t != null);
    summary[type] = { times, warmP50ms: percentile(warm, 0.5), warmP95ms: percentile(warm, 0.95) };
  }
  return { ...summary, mixed: mixed.length, originalFlashes, misses };
}
