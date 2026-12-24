// storage-upgrade.js — bringing a library saved by an older version up to the current standards, all of it behind the one
// button of Settings → Storage → Library upgrades. What there is to do is this file's to know, not the person's:
//   · pages stored before images were kept apart (db.js) moved to today's layout;
//   · every gallery below today's form (gallery-model.js GALLERY_FORMAT) brought to it;
//   · category and rating filled in from the source details a gallery already holds.

import { t } from './i18n.js';
import { formatCount } from './format.js';
import { showProgress, alertDialog } from './notice.js';
import * as api from './api.js';
import { refusedForNow } from './backend-error.js';
import { pickTitle } from './titles.js';

const pagesLeft = async () => (api.capabilities.storageLayout ? (await api.maintenance.storageLayout.status()).remaining : 0);

// Whether the library needs updating. (Category and rating alone don't ask for it: a gallery whose source says neither, or
// is no longer installed, would ask for ever.)
export async function updatePending() {
  const [pages, galleries] = await Promise.all([pagesLeft(), api.maintenance.upgrades.pending()]);
  return !!(pages || galleries.length);
}

// Everything there is to do, behind one progress window; Stop keeps what's done, and the next run goes on from there.
// The desktop app first keeps a copy of every gallery's details in its own folder, without a word (desktop/server/
// library.js upgradeBackup). A gallery that can't be changed or read now (its folder in use by another app, still being
// scanned, or away) is passed over and named at the end: a later run updates it.
export async function updateLibrary() {
  let stop = false, step = 0;
  const left = [], stopped = () => stop;
  const [pages, galleries, unclassified] = await Promise.all([pagesLeft(), api.maintenance.upgrades.pending(), classifyPending()]);
  const steps = [
    ...(pages ? [convertPages] : []),
    ...(galleries.length ? [(at) => upgradeGalleries(galleries, left, at)] : []),
    ...(unclassified.length ? [(at) => classify(unclassified, at)] : []),
  ];
  const modal = showProgress({ title: t('upgrade.title'), body: t('upgrade.body'), stopLabel: t('upgrade.stop'), onStop: () => { stop = true; } });
  // `part`: how much of the running step is done, 0–1.
  const progress = (part) => { const pct = Math.floor(100 * (step + part) / steps.length); modal.update(pct, 100, `${pct}%`); };
  try {
    await api.maintenance.upgrades.backup();
    for (const run of steps) {
      if (stop) break;
      await run({ stopped, progress });
      step++;
    }
  } finally {
    modal.close();
  }
  if (!left.length) return;
  const names = await Promise.all(left.slice(0, 20).map(async (id) => pickTitle((await api.meta.get(id).catch(() => null)) || {}, 'en') || id));
  await alertDialog({ title: t('upgrade.left_title'), body: t('upgrade.left_body', { n: formatCount(left.length) }),
    detail: [...names, ...(left.length > names.length ? ['…'] : [])].join('\n') });
}

// (The covers are few beside the pages: the last tenth.)
const convertPages = ({ stopped, progress }) => api.maintenance.storageLayout.convert({ stopped,
  onProgress: ({ phase, done, total }) => progress(phase === 'covers' ? 0.9 + 0.1 * done / total : 0.9 * done / (total || 1)) });

async function upgradeGalleries(ids, left, { stopped, progress }) {
  for (const [i, id] of ids.entries()) {
    if (stopped()) return;
    const ok = await api.maintenance.upgrades.run(id).catch((e) => { console.warn(`[shiori] gallery ${id} wasn't updated:`, e); return false; });
    if (!ok) left.push(id);
    progress((i + 1) / ids.length);
  }
}

// ── Category and rating ──
// A gallery saved before these were kept gets them from its stored source details: the bridge
// answers with generic tags read from that record (nothing is downloaded), merged in here without
// moving the gallery in the "Last updated" order.

const CLASS_TYPES = new Set(['category', 'rating']);

// Galleries that hold source details but no rating yet. One that carries the versions that read it
// (`sourceVersions`) was read by an installed source: its details are that source's to read again, not
// the bridge's. None where nothing answers it, or in a library kept as files.
async function classifyPending() {
  if (!api.capabilities.browserLibrary) return [];
  const { available } = await import('./ext-bridge.js');
  if (!(await available())) return [];
  const metas = await api.meta.all();
  return metas
    .filter(m => m.source && m.sourceMetadata && !m.sourceVersions && !m.isStub && !(m.tags || []).some(tg => tg?.type === 'rating'))
    .map(m => ({ id: String(m.galleryId), source: m.source }));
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

async function classify(pending, { stopped, progress }) {
  const { request } = await import('./ext-bridge.js');
  let quiet = false, next = 0, done = 0;
  const worker = async () => {
    while (!stopped() && !quiet && next < pending.length) {
      const { id, source } = pending[next++];
      const res = await request({ type: 'EXT_DERIVE_META', galleryId: id, source }, 15000);
      if (!res) { quiet = true; break; }   // nothing answered — don't walk the rest into timeouts
      // A gallery whose folder can't be changed now (hidden, in use by another app — one app changes a
      // folder's galleries at a time — or still being scanned after it came back: backend-error.js
      // refusedForNow) is passed over: a later run fills it in.
      if (res.ok) await _applyClassTags(id, res.tags).catch((e) => { if (!refusedForNow(e) && e?.reason !== 'hidden') throw e; });
      progress(++done / pending.length);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}
