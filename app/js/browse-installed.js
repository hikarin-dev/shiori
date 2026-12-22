// browse-installed.js — the sources installed in Shiori Desktop, for the Browse page (browse.js lists them after the
// app's own and before a helper's). Each is asked through the desktop app, which runs them in one place for every page
// and answers in the shapes a helper's source answers (browse-helper.js); the page asks one as it asks a helper's.
// Shaped as the helper is: sources(), pending(), heard(), watch(), call(); and shortId(), the short id each card or
// item it answered came with. There only where the desktop app answers: its windows (platform.js installed), and the
// pages whose library it keeps (api.js installed), whose app may be older than them and answer none.
import { installed as windowInstalled } from './platform.js';
import { installed as servedInstalled, onReconnect } from './api.js';

// `ask`: { sources(), call(source, call, args) }, each → { ok, value } or { ok: false, code, message, page? }; `onReady(cb)`:
// told whenever they are to be asked for again: what is installed changed, or the connection asked over came back (null:
// neither is told of).
export function createInstalled({ ask, onReady = null }) {
  let known = [], waiting = false, started = false, heard = Promise.resolve();
  const shorts = new Map();   // `${source} ${ref}` → its short id
  const watchers = new Set();
  const tell = () => { for (const cb of [...watchers]) { try { cb(); } catch { /* its own */ } } };

  // An app that doesn't answer the question has none; one that has gone keeps what it said until it is back.
  function load() {
    heard = Promise.resolve().then(() => ask.sources()).then((reply) => (reply?.ok && Array.isArray(reply.value) ? reply.value : []),
      (e) => (e?.code === 'unavailable' ? known : [])).then((now) => {
      const changed = waiting || JSON.stringify(now) !== JSON.stringify(known);
      known = now;
      waiting = false;
      if (changed) tell();
    });
  }
  const start = () => {
    if (started) return;
    started = true;
    waiting = true;
    onReady?.(load);
    load();
  };
  const remember = (source, value) => {
    for (const x of [value, ...(Array.isArray(value?.items) ? value.items : [])]) if (x?.short != null && x.ref != null) shorts.set(`${source} ${x.ref}`, String(x.short));
  };

  return {
    // Its sources as last heard; asking for them the first time.
    sources() { start(); return known; },
    // Whether their first word is still awaited.
    pending() { start(); return waiting; },
    // Settles once the latest ask has its answer.
    heard: async () => { start(); let was; do { was = heard; await was; } while (was !== heard); },
    // `cb()` on every change of sources() or pending(). Returns the way to stop.
    watch(cb) { watchers.add(cb); return () => watchers.delete(cb); },
    // Call `call` of its source `source` (null: of all of them) with `args`: its answer, or an Error with a code (and, with `check`, the `page`
    // of the site a person passes what it asks of them on).
    async call(source, call, args) {
      const reply = await Promise.resolve().then(() => ask.call(source, call, args)).catch(() => null);
      if (!reply) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
      if (!reply.ok) throw Object.assign(new Error(String(reply.message || 'refused')), { code: reply.code, ...(reply.page ? { page: reply.page } : {}) });
      remember(source, reply.value);
      return reply.value ?? null;
    },
    // The short id its answer gave item or chapter `ref` of source `source`, or null.
    shortId: (source, ref) => shorts.get(`${source} ${ref}`) ?? null,
  };
}

export const installed = windowInstalled ? createInstalled({ ask: windowInstalled, onReady: windowInstalled.watch })
  : servedInstalled ? createInstalled({ ask: servedInstalled, onReady: onReconnect }) : null;
