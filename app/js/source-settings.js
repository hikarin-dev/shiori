// source-settings.js — what Settings keeps of the Browse page's sources, each as a list of their ids in the app's own
// storage: the ones turned off (kv 'browseSourcesOff', so a source added later is on) and their order (kv
// 'browseSourcesOrder', so a source added later comes after the ones placed, in the engine's own order). The engine
// (browse.js) leaves the ones off out of what it lists and lists them all in that order; Settings sets both
// (src/routes/settings/browse.tsx).
//
//   sourcesOff.ids()          the ids as last read: none until the first read, made as this is (and again on another
//                             window's change)
//   sourcesOff.set(id, off)   one turned off, or on again: kept at once, and told to every watcher
//   sourcesOrder.ids()        the ids in their order, as last read (the same way)
//   sourcesOrder.set(ids)     the order: kept at once, and told to every watcher
//   ….watch(cb)               cb() on every change of ids(), here or in another window; returns its stop
import { kv as platformKv } from './platform.js';

// A list of ids kept under `key` of `kv` (platform.kv's shape: get, set, watch).
function createIds(kv, key) {
  let ids = [], writes = 0;
  const heard = new Set();
  const tell = () => { for (const cb of [...heard]) { try { cb(); } catch { /* its own */ } } };
  const idsOf = (value) => (Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && id))] : []);
  // (A read that started before a write never lands over it.)
  const read = () => {
    const before = writes;
    kv.get([key]).then((stored) => {
      const next = idsOf(stored[key]);
      if (before !== writes || JSON.stringify(next) === JSON.stringify(ids)) return;
      ids = next;
      tell();
    }, () => {});
  };
  read();
  kv.watch?.((changed) => { if (changed === key || changed === null) read(); });
  return {
    ids: () => ids,
    put(value) {
      const next = idsOf(value);
      if (JSON.stringify(next) === JSON.stringify(ids)) return;
      writes++;
      ids = next;
      kv.set({ [key]: ids });
      tell();
    },
    watch(cb) { heard.add(cb); return () => heard.delete(cb); },
  };
}

export function createSourcesOff(kv) {
  const list = createIds(kv, 'browseSourcesOff');
  return {
    ids: list.ids,
    set: (id, off) => list.put(off ? [...list.ids(), id] : list.ids().filter((x) => x !== id)),
    watch: list.watch,
  };
}

export function createSourcesOrder(kv) {
  const list = createIds(kv, 'browseSourcesOrder');
  return { ids: list.ids, set: (ids) => list.put(ids), watch: list.watch };
}

export const sourcesOff = createSourcesOff(platformKv);
export const sourcesOrder = createSourcesOrder(platformKv);
