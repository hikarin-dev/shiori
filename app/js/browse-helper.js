// browse-helper.js — the sources a helper running beside the app adds to the Browse page at run time, over the bridge
// (ext-bridge.js). The app has no code and no word for any of them: it shows them by the names the helper gives,
// after its own (browse.js listed), and asks the helper whatever the page asks of one. Two requests, both optional for
// a helper (one that answers neither adds nothing):
//
//   EXT_BROWSE_SOURCES                  → { sources: [{ id, name, lists, search, filters?, layout?, sorts?, tags?, detailsApart?, quality?, languages?, installed? }] }
//       What it offers now: `lists` as the built-in sources' registry gives them (a kind the page has a word for,
//       'popular', 'latest', 'ongoing', or { id, name } shown as given), `search` whether it searches, and a search's
//       `filters`, `layout`, `sorts` and `tags` (the kinds of tag it takes) as a built-in source's entry declares them
//       (sources/README.md), `detailsApart: 'each'` where a card's details cost a request each (below), `languages` where its series may be in several, and `installed` where it is one the person installed from a repository. Asked the first
//       time the page lists sources and again whenever the bridge says it is ready; the last answer is kept in this
//       browser (`shiori-helper-sources`) so the next page load shows the same at once, and replaced by the next
//       (an answer of none is not kept: where no helper answers, nothing is written).
//   EXT_BROWSE { source, call, args }   → { ok: true, answer } | { ok: false, code, page? }
//       One call of the page's, the person's own action forwarded as it is (a search's text as typed):
//         list(kind, next) / search(query, next)  → { items: [{ ref, title, cover, details? }], next }
//                      (a search with filters or an order chosen, or tags: search(query, next, details,
//                      { filters?, sort?, tags? }), the query possibly empty; `tags` [{ type, name }] in the library's
//                      types, the query then the words alone)
//                      (`details` as sources/README.md has them; asked as list(kind, next, true) or search(query,
//                      next, true) where the page shows them, a grid, after the same part asked without: the cards
//                      are shown from that answer and wait for nothing, their details filled in when this one comes;
//                      none for a front row; of a source with `detailsApart: 'each'` a card at a time: the card's ref
//                      in place of `true`, the part answered with that card alone)
//         item(ref)    → as a built-in module's (sources/README.md), and the page count of what is read: a single
//                        work's `length`, or each chapter's; a chapter its list gives none for is asked item() of
//                        its own ref as it is opened, which answers its `length` (browse-read.js)
//         thumbs(ref, next) → a single work's page thumbnails, as a built-in module's (sources/README.md: only
//                        where its item() says `thumbs: true`; asked a part at a time as the grid nears the window)
//         cover(value) → { dataUrl }  (the picture as served)
//         link(ref)    → the address of its page at the source, or null
//         quality(gallery?, choose?) → where it is listed with `quality` (its pictures come in more than one): what a
//                        download asks, { options: [{ id, name, names? }], chosen, held } (browse.js quality); with
//                        `choose`, that one for every download from now on
//         refresh()    → anything: its lists are to be read from its site again (one that keeps none, or doesn't know the
//                        call, may refuse)
//         reads(address), with no `source` → { source, ref } of one of its sources, or null
//       `code` is one of the engine's (browse.js): unavailable, throttled, not-found, sign-in, changed; or check, with
//       the `page` of the source's site that asks the person something first, which they pass in this browser. No
//       answer at all is `unavailable`.
//
// Nothing else is asked of a helper for its sources. Reading one of its items makes the gallery from what item() said
// (browse-read.js); its pages are the helper's to supply, as for any gallery of a source that isn't the app's: the
// reader's position fact (EXT_READER_POSITION), and Download's intent (services.js CACHE_ALL_PAGES → EXT_DOWNLOAD).
// The app's own fetching, pacing and download job never touch a helper's source.
const KEY = 'shiori-helper-sources';
const FIRST_WORD = 6000;   // a page's first ask may go before the bridge is injected (at document_idle)
const CALL = 60_000;

// One of its sources as the page may show it; null where it says nothing usable.
function sourceOf(s) {
  if (!s || typeof s !== 'object' || s.id == null || s.id === '') return null;
  const lists = (Array.isArray(s.lists) ? s.lists : [])
    .filter((l) => (typeof l === 'string' && l) || (l && typeof l === 'object' && l.id != null && l.name != null))
    .map((l) => (typeof l === 'string' ? l : { id: String(l.id), name: String(l.name) }));
  // (Its filters, search orders and the kinds of tag its search takes as it declares them: browse.js filtersOf, sortsOf
  // and tagsOf keep what the page may use.)
  return { id: String(s.id), name: String(s.name ?? s.id), lists, search: !!s.search,
    ...(Array.isArray(s.filters) ? { filters: s.filters } : {}), ...(Array.isArray(s.layout) ? { layout: s.layout } : {}), ...(Array.isArray(s.sorts) ? { sorts: s.sorts } : {}),
    ...(Array.isArray(s.tags) ? { tags: s.tags } : {}), ...(s.detailsApart === 'each' ? { detailsApart: 'each' } : {}), ...(s.quality === true ? { quality: true } : {}), ...(s.languages === true ? { languages: true } : {}), ...(s.installed === true ? { installed: true } : {}) };
}
const sourcesOf = (list) => {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const one = sourceOf(s);
    if (one && !out.some((o) => o.id === one.id)) out.push(one);
  }
  return out;
};

// `request(msg, timeoutMs)` → the answer or null (ext-bridge.js's); `onReady(cb)`: told whenever the bridge says it is
// ready; `store`: where the last answer is kept (localStorage's shape), or null.
export function createHelper({ request, onReady, store = null }) {
  let known = [], keptText = null;
  let seeded = false, started = false, waiting = false;
  let asks = 0, heard = Promise.resolve();
  const watchers = new Set();
  try {
    keptText = store?.getItem(KEY) ?? null;
    if (keptText != null) { known = sourcesOf(JSON.parse(keptText)); seeded = true; }
  } catch { /* nothing kept */ }

  const tell = () => { for (const cb of [...watchers]) { try { cb(); } catch { /* its own */ } } };
  function ask() {
    const mine = ++asks;
    const before = waiting;
    waiting = !seeded;
    heard = request({ type: 'EXT_BROWSE_SOURCES' }, FIRST_WORD).catch(() => null).then((answer) => {
      if (mine !== asks) return;   // a later ask's answer is the one that counts
      const next = sourcesOf(answer?.sources);
      const changed = JSON.stringify(next) !== JSON.stringify(known) || waiting;
      known = next; seeded = true; waiting = false;
      const text = next.length ? JSON.stringify(next) : null;
      try {
        if (text === null) { if (keptText !== null) store?.removeItem(KEY); } else if (text !== keptText) store?.setItem(KEY, text);
        keptText = text;
      } catch { /* not kept */ }
      if (changed) tell();
    });
    if (waiting !== before) tell();
  }
  const start = () => {
    if (started) return;
    started = true;
    onReady(ask);
    ask();
  };

  return {
    // Its sources as last heard (the kept answer until then); asking for them the first time.
    sources() { start(); return known; },
    // Whether its first word is still awaited with nothing kept from before.
    pending() { start(); return waiting; },
    // Settles once the latest ask has its answer.
    heard: async () => { start(); let was; do { was = heard; await was; } while (was !== heard); },
    // `cb()` on every change of sources() or pending(). Returns the way to stop.
    watch(cb) { watchers.add(cb); return () => watchers.delete(cb); },
    // Call `call` of its source `source` (null: of the helper itself) with `args`: its answer, or an Error with a code.
    async call(source, call, args) {
      const answer = await request({ type: 'EXT_BROWSE', ...(source == null ? {} : { source }), call, args }, CALL).catch(() => null);
      if (!answer) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
      if (answer.ok) return answer.answer ?? null;
      throw Object.assign(new Error(String(answer.error || 'refused')), { code: answer.code,
        ...(typeof answer.page === 'string' && answer.page.startsWith('https://') ? { page: answer.page, inBrowser: true } : {}) });
    },
  };
}

// This window's helper, over the bridge (loaded only when the page first lists sources); none where there is no window.
let bridge = null;
const bridged = () => (bridge ??= import('./ext-bridge.js'));
export const helper = globalThis.window?.postMessage ? createHelper({
  request: async (msg, timeout) => (await bridged()).request(msg, timeout),
  onReady: (cb) => { bridged().then((b) => b.onReady(cb)); },
  store: globalThis.localStorage ?? null,
}) : null;
