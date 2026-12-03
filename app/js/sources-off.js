// sources-off.js — the Browse page's sources turned off in Settings: kept in the app's own storage as the list of
// their ids (kv 'browseSourcesOff'), so a source added later is on. The engine (browse.js) leaves them out of what it
// lists; Settings turns them off and on (src/routes/settings/browse.tsx).
//
//   ids()            the ids as last read: none until the first read, made as this is (and again on another
//                    window's change)
//   set(id, off)     one turned off, or on again: kept at once, and told to every watcher
//   watch(cb)        cb() on every change of ids(), here or in another window; returns its stop
import { kv as platformKv } from './platform.js';

const KEY = 'browseSourcesOff';

// Over `kv` (platform.kv's shape: get, set, watch).
export function createSourcesOff(kv) {
  let ids = [], writes = 0;
  const heard = new Set();
  const tell = () => { for (const cb of [...heard]) { try { cb(); } catch { /* its own */ } } };
  const idsOf = (value) => (Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && id))] : []);
  // (A read that started before a write never lands over it.)
  const read = () => {
    const before = writes;
    kv.get([KEY]).then((stored) => {
      const next = idsOf(stored[KEY]);
      if (before !== writes || JSON.stringify(next) === JSON.stringify(ids)) return;
      ids = next;
      tell();
    }, () => {});
  };
  read();
  kv.watch?.((key) => { if (key === KEY || key === null) read(); });
  return {
    ids: () => ids,
    set(id, off) {
      const next = off ? idsOf([...ids, id]) : ids.filter((x) => x !== id);
      if (JSON.stringify(next) === JSON.stringify(ids)) return;
      writes++;
      ids = next;
      kv.set({ [KEY]: ids });
      tell();
    },
    watch(cb) { heard.add(cb); return () => heard.delete(cb); },
  };
}

export const sourcesOff = createSourcesOff(platformKv);
