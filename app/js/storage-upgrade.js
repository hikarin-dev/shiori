// storage-upgrade.js — bringing a library saved by an older version up to the current standards,
// behind Settings → Library upgrades:
//   · image storage: moving a library stored before images were kept apart (db.js) to the new
//     layout — a one-time prompt after the update (convert gradually, as galleries change, or all
//     now) and the conversion with its progress;
//   · the form each gallery is kept in (gallery-model.js GALLERY_FORMAT): every one below today's brought to it;
//   · category and rating: filled in from the source details a gallery already holds.

import * as platform from './platform.js';
import { t } from './i18n.js';
import { formatBytes, formatCount } from './format.js';
import { ask, showProgress, alertDialog } from './notice.js';
import * as api from './api.js';
import { refusedForNow } from './backend-error.js';
import { pickTitle } from './titles.js';

// { pages, converted, remaining, bytes }: bytes estimates what converting the rest writes.
export async function storageEstimate() {
  const [status, stats] = await Promise.all([api.maintenance.storageLayout.status(), api.galleries.stats()]);
  const bytes = status.pages ? Math.round(stats.totalSize * status.remaining / status.pages) : 0;
  return { ...status, bytes };
}

// Convert everything now behind a progress modal; Stop leaves the rest to convert as it changes.
// Resolves true when everything was converted.
export async function convertNow() {
  let stop = false;
  const modal = showProgress({ title: t('storage.converting'), body: t('storage.converting_body'),
    stopLabel: t('storage.stop'), onStop: () => { stop = true; } });
  try {
    const done = await api.maintenance.storageLayout.convert({
      stopped: () => stop,
      onProgress: ({ phase, done, total }) => modal.update(done, total,
        t(phase === 'covers' ? 'storage.covers_progress' : 'storage.pages_progress', { done: formatCount(done), total: formatCount(total) })),
    });
    if (done) platform.kv.set({ storageLayout: 'done' });
    return done;
  } finally {
    modal.close();
  }
}

// Once, after the update, when pages are still stored the old way: how to convert them. One tab
// asks; the answer is kept.
export async function offerStorageUpgrade() {
  const ask1 = async () => {
    const { storageLayout } = await platform.kv.get(['storageLayout']);
    if (storageLayout) return;
    const est = await storageEstimate();
    if (!est.remaining) { platform.kv.set({ storageLayout: 'done' }); return; }
    const choice = await ask({
      title: t('storage.title'),
      body: t('storage.body', { pages: formatCount(est.remaining), size: formatBytes(est.bytes) }),
      choices: [
        { value: 'gradual', label: t('storage.gradual'), detail: t('storage.gradual_desc') },
        { value: 'now', label: t('storage.now'), detail: t('storage.now_desc', { size: formatBytes(est.bytes) }) },
      ],
    });
    platform.kv.set({ storageLayout: choice });
    if (choice === 'now') await convertNow();
  };
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('shiori-storage-upgrade', { ifAvailable: true }, (lock) => lock && ask1()) : ask1();
}

// ── Every gallery to today's form ──
export const upgradePending = () => api.maintenance.upgrades.pending();

// Every pending gallery updated behind a progress modal, their details saved to a file first; Stop keeps what's
// done. One that can't be changed or read now (its folder in use by another app, still being scanned, or away) is
// passed over and named at the end: still pending, a later run updates it.
export async function upgradeAll() {
  const pending = await upgradePending();
  if (!pending.length) return;
  let stop = false, done = 0;
  const left = [];
  const modal = showProgress({ title: t('upgrade.title'), body: t('upgrade.body'),
    stopLabel: t('storage.stop'), onStop: () => { stop = true; } });
  try {
    const { saveDetails } = await import('./backup-ui.js');
    await saveDetails();
    for (const id of pending) {
      if (stop) break;
      const ok = await api.maintenance.upgrades.run(id).catch((e) => { console.warn(`[shiori] gallery ${id} wasn't updated:`, e); return false; });
      if (!ok) left.push(id);
      modal.update(++done, pending.length, t('classify.progress', { done: formatCount(done), total: formatCount(pending.length) }));
    }
  } finally {
    modal.close();
  }
  if (!left.length) return;
  const names = await Promise.all(left.slice(0, 20).map(async (id) => pickTitle((await api.meta.get(id).catch(() => null)) || {}, 'en') || id));
  await alertDialog({ title: t('upgrade.left_title'), body: t('upgrade.left_body', { n: formatCount(left.length) }),
    detail: [...names, ...(left.length > names.length ? ['…'] : [])].join('\n') });
}

// ── Category and rating ──
// A gallery saved before these were kept gets them from its stored source details: the bridge
// answers with generic tags read from that record (nothing is downloaded), merged in here without
// moving the gallery in the "Last updated" order.

const CLASS_TYPES = new Set(['category', 'rating']);

// Galleries that hold source details but no rating yet. One that carries the versions that read it
// (`sourceVersions`) was read by an installed source: its details are that source's to read again, not
// the bridge's.
export async function classifyPending() {
  const metas = await api.meta.all();
  return metas
    .filter(m => m.source && m.sourceMetadata && !m.sourceVersions && !m.isStub && !(m.tags || []).some(tg => tg?.type === 'rating'))
    .map(m => ({ id: String(m.galleryId), source: m.source }));
}

// Whether anything can answer; without it the upgrade isn't offered.
export async function classifyAvailable() {
  const { available } = await import('./ext-bridge.js');
  return available();
}

async function _applyClassTags(gid, tags) {
  const add = (tags || []).filter(tg => CLASS_TYPES.has(tg?.type) && tg.name)
    .map(tg => ({ type: tg.type, name: String(tg.name), url: '' }));
  if (!add.length) return;
  const meta = await api.meta.get(gid);
  if (!meta) return;
  const types = new Set(add.map(tg => tg.type));
  const merge = (list) => [...add, ...(list || []).filter(tg => !types.has(tg?.type))];
  const patch = { tags: merge(meta.tags) };
  if (Array.isArray(meta.seriesTags)) patch.seriesTags = merge(meta.seriesTags);
  await api.galleries.mutate(gid, patch, { touch: false });
}

// Update every pending gallery behind a progress modal; Stop keeps what's done. Resolves the
// number of galleries processed.
export async function classifyNow() {
  const { request } = await import('./ext-bridge.js');
  const pending = await classifyPending();
  let stop = false, next = 0, done = 0;
  const modal = showProgress({ title: t('classify.title'), body: t('classify.body'),
    stopLabel: t('storage.stop'), onStop: () => { stop = true; } });
  const worker = async () => {
    while (!stop && next < pending.length) {
      const { id, source } = pending[next++];
      const res = await request({ type: 'EXT_DERIVE_META', galleryId: id, source }, 15000);
      if (!res) { stop = true; break; }   // nothing answered — don't walk the rest into timeouts
      // A gallery whose folder can't be changed now (hidden, in use by another app — one app changes a
      // folder's galleries at a time — or still being scanned after it came back: backend-error.js
      // refusedForNow) is passed over, still pending: a later run updates it.
      if (res.ok) await _applyClassTags(id, res.tags).catch((e) => { if (!refusedForNow(e) && e?.reason !== 'hidden') throw e; });
      done++;
      modal.update(done, pending.length, t('classify.progress', { done: formatCount(done), total: formatCount(pending.length) }));
    }
  };
  try {
    await Promise.all(Array.from({ length: 4 }, worker));
  } finally {
    modal.close();
  }
  return done;
}
