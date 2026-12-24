// stand-in-browse-helper.mjs — a made-up helper adding sources to the Browse page, answering over the real bridge
// (app/js/ext-bridge.js) as the relay a helper injects would: it takes the page's { __shiori: 'to-ext' } messages and
// posts { __shiori: 'from-ext' } answers, none before it is "injected" (`readyAfter` ms after the document starts, as a
// relay injected at document_idle; then it says it is ready). helperSays(page, spec) installs it in the page before it
// loads; its spec stays window.__helper.spec, and every message it was sent is kept in window.__helper.asked (those sent before it was injected in .lost).
//
// A list asked for one card's details (list(kind, next, ref)) answers that card alone, with them.
//
// spec.sources: what it announces (EXT_BROWSE_SOURCES), after `wordAfter` ms; null: it never answers that. Its
// answers to EXT_BROWSE for a source <id>: a list <kind> six items "<name> <kind> <i>" (ref "<id>-<kind>-<i>"); a
// search two, "<name> <query> <i>" (ref "<id>-found-<i>"); an item its ref as its title, the tag "Made-up", five pages
// (`length`), or, a ref starting "series", two chapters of four pages; a cover a made-up 1x1 picture; a link
// "https://helper.test/<id>/<ref>", and reads that address as <ref>. spec.fail: { "<id>:<call>": code } answered as
// that code (or { code, page }). A list asked with its details (list(kind, next, true)) gives each item details: { numPages: 10 + i, tags:
// [artist "helper artist"] }, after spec.detailsAfter ms where said (the same list asked without waits for nothing);
// with spec.chapters, a series' count in place of the page count, { numChapters: 100 + i }, in the answer without too. PING, EXT_SITES (its sources, downloadable) and EXT_DOWNLOAD are answered as a helper that runs them;
// anything else with nothing.
export const helperSays = (page, spec) => page.evaluateOnNewDocument(install, spec);

function install(spec) {
  // (In the page alone, never a frame in it: a helper's relay runs in the top page.)
  if (window !== window.top) return;
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const state = { asked: [], lost: [], injected: false, spec };
  const sources = spec.sources;
  const nameOf = (id) => sources?.find((s) => s.id === id)?.name ?? id;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function browse({ source, call, args }) {
    if (call === 'list' && args[2] && spec.detailsAfter) await wait(spec.detailsAfter);
    const code = spec.fail?.[`${source}:${call}`];
    if (code) return { ok: false, ...(typeof code === 'string' ? { code } : code) };
    const ok = (answer) => ({ ok: true, answer });
    if (call === 'list') {
      const counted = (i) => (spec.chapters ? { numChapters: 100 + i } : { numPages: 10 + i });
      const details = (i) => (args[2] ? { details: { ...counted(i), tags: [{ type: 'artist', name: 'helper artist' }] } }
        : spec.chapters ? { details: counted(i) } : {});
      const all = Array.from({ length: 6 }, (_, i) => ({ ref: `${source}-${args[0]}-${i}`, title: `${nameOf(source)} ${args[0]} ${i}`, cover: `c:${i}`, ...details(i) }));
      return ok({ items: typeof args[2] === 'string' ? all.filter((c) => c.ref === args[2]) : all, next: null });
    }
    if (call === 'search') return ok({ items: Array.from({ length: 2 }, (_, i) => ({ ref: `${source}-found-${i}`, title: `${nameOf(source)} ${args[0]} ${i}`, cover: `c:${i}` })), next: null });
    if (call === 'item') {
      const ref = String(args[0]);
      return ok(ref.startsWith('series')
        ? { title: ref, cover: 'c:0', tags: ['Made-up'], chapters: [1, 2].map((n) => ({ ref: `${ref}#${n}`, title: `Part ${n}`, length: 4 })) }
        : { title: ref, cover: 'c:0', tags: ['Made-up'], length: 5 });
    }
    if (call === 'cover') return ok({ dataUrl: PIXEL });
    if (call === 'link') return ok(`https://helper.test/${source}/${encodeURIComponent(args[0])}`);
    if (call === 'reads') {
      const url = new URL(args[0]);
      const [, id, ref, ...rest] = url.pathname.split('/');
      return ok(url.hostname === 'helper.test' && sources?.some((s) => s.id === id) && ref && !rest.length ? { source: id, ref: decodeURIComponent(ref) } : null);
    }
    return { ok: false, code: 'not-found' };
  }
  async function answer(msg) {
    switch (msg?.type) {
      case 'PING': return { ok: true };
      case 'EXT_SITES': return { sites: Object.fromEntries((sources || []).map((s) => [s.id, { name: s.name, canDownload: true }])) };
      case 'EXT_BROWSE_SOURCES': await wait(spec.wordAfter ?? 0); return sources == null ? null : { sources };
      case 'EXT_BROWSE': return browse(msg);
      case 'EXT_DOWNLOAD': return { ok: true, started: true };
      default: return null;
    }
  }
  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.data?.__shiori !== 'to-ext') return;
    const { id, msg } = e.data;
    if (!state.injected) { state.lost.push(msg); return; }
    state.asked.push(msg);
    if (id != null) window.postMessage({ __shiori: 'from-ext', replyTo: id, response: await answer(msg) }, location.origin);
  });
  setTimeout(() => {
    state.injected = true;
    window.postMessage({ __shiori: 'from-ext', ready: true }, location.origin);
  }, spec.readyAfter ?? 50);
  globalThis.__helper = state;
}
