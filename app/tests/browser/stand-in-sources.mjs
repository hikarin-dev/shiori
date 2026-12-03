// stand-in-sources.mjs — made-up sources for the Browse page's tests, run by the app's own engine (browse.js:
// its gate, its five-minute keeping, its codes) in place of the built-in ones. openPage(browser, origin,
// { browse: STAND_IN }) answers app/js/browse.js wired to them (harness.mjs browseEntry), and standIn(page,
// spec) defines them in the page before it loads. Nothing leaves the page: the transport answers every
// request itself and keeps it in window.__standIn.requests.
//
// spec.sources: [{ id, name, lists: { <kind>: { total, part } }, search: { <query>: count } | false,
//   chapters?: count, locked?: [index…], pages?: count }]. A list's items are "<name> <kind> <i>" (ref
// "<id>-<kind>-<i>"), a search's "<name> <query> <i>"; an item's title is its ref's, a ref starting "single" is a
// single work (no chapters), one holding "wide" has a landscape cover; a ref "<own>~<anything>" is another way to item
// <own>, which answers <own> as its own ref. Every item has the tags "Action" and "Drama"; its chapters are
// "Chapter <i + 1>" (ref "<item ref>#<i>"). A chapter or a single work has `pages`
// pages (12 unless said), each a picture asked for at ".../page/<ref>/<n>".
// spec.fail: keys ("<id>:list:<kind>", "<id>:search", "<id>:item", "<id>:pages") that fail while listed in
// window.__standIn.fail, as unavailable unless spec.codes names another code for the key; spec.delays: { <key>: ms } before a key's answer (a page's picture too: "<id>:page");
// spec.holds (keys), or window.__standIn.held(key), holds a key's answers until window.__standIn.release(key).
// Each source's module gives a link: "https://example.com/<id>/<ref>", and reads that address (and only that) as <ref>.
// spec.sources[].icon: its module offers icon(), a picture asked for at "standin://x/<id>/icon/" (key "<id>:icon").
// spec.sources[].details: its lists' and searches' items at an even place carry details (a page count of 20 + i;
// the tags japanese (a language), Manga (a category), "artist <i>" and action), the odd ones none.
export const STAND_IN = 'globalThis.__standIn.wiring';

export const standIn = (page, spec) => page.evaluateOnNewDocument(install, spec);

function install(spec) {
  const covers = new Map();
  const picture = (wide) => {
    if (!covers.has(wide)) {
      const c = new OffscreenCanvas(wide ? 320 : 200, wide ? 180 : 283), x = c.getContext('2d');
      x.fillStyle = wide ? '#2a6' : '#a62'; x.fillRect(0, 0, c.width, c.height);
      covers.set(wide, c.convertToBlob({ type: 'image/png' }).then((b) => b.arrayBuffer()));
    }
    return covers.get(wide);
  };
  const DETAILS = (i) => ({ numPages: 20 + i, tags: [
    { type: 'language', name: 'japanese' }, { type: 'category', name: 'Manga' }, { type: 'artist', name: `artist ${i}` }, { type: 'tag', name: 'action' },
  ] });
  const detailed = (source, i) => (source.details && i % 2 === 0 ? { details: DETAILS(i) } : {});
  const holds = new Map();
  const state = {
    requests: [], fail: new Set(spec.fail || []), codes: spec.codes || {}, delays: spec.delays || {},
    held: (key) => { let release; holds.set(key, { promise: new Promise((r) => { release = r; }), release: () => release() }); },
    release: (key) => { holds.get(key)?.release(); holds.delete(key); },
  };
  const json = (url, value) => ({ status: 200, url, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)).buffer });
  const answer = async (source, url) => {
    const [, id, what, ...rest] = new URL(url).pathname.split('/');
    const arg = decodeURIComponent(rest.join('/'));
    const part = Number(new URL(url).searchParams.get('part') || 0);
    const key = what === 'list' ? `${id}:list:${arg}` : `${id}:${what}`;
    if (state.delays[key]) await new Promise((r) => setTimeout(r, state.delays[key]));
    if (holds.has(key)) await holds.get(key).promise;
    if (what === 'cover' || what === 'page' || what === 'icon') return { status: 200, url, headers: { 'content-type': 'image/png' }, body: await picture(what === 'cover' && arg.includes('wide')) };
    if (state.fail.has(key)) return json(url, { fail: state.codes[key] || 'unavailable' });
    const cover = (ref) => `standin://x/${id}/cover/${encodeURIComponent(ref)}`;
    if (what === 'list') {
      const { total, part: size } = source.lists[arg];
      const from = part * size, to = Math.min(total, from + size);
      const items = Array.from({ length: Math.max(0, to - from) }, (_, k) => {
        const i = from + k, ref = `${id}-${arg}-${i}`;
        return { ref, title: `${source.name} ${arg} ${i}`, cover: cover(ref), ...detailed(source, i) };
      });
      return json(url, { items, next: to < total ? part + 1 : null });
    }
    if (what === 'search') {
      const n = source.search[arg.toLowerCase()] ?? 0;
      return json(url, { items: Array.from({ length: n }, (_, i) => ({ ref: `${id}-found-${i}`, title: `${source.name} ${arg} ${i}`, cover: cover(`${id}-found-${i}`), ...detailed(source, i) })), next: null });
    }
    if (what === 'pages') {
      return json(url, { values: Array.from({ length: source.pages ?? 12 }, (_, i) => `standin://x/${id}/page/${encodeURIComponent(arg)}/${i + 1}`) });
    }
    if (what === 'item') {
      const own = arg.split('~')[0], single = own.startsWith('single');
      return json(url, {
        ...(own !== arg ? { ref: own } : {}), title: own, cover: cover(own), tags: ['Action', 'Drama'],
        ...(single ? {} : { chapters: Array.from({ length: source.chapters ?? 5 }, (_, i) => ({ ref: `${own}#${i}`, title: `Chapter ${i + 1}`, locked: (source.locked || []).includes(i) })) }),
      });
    }
    return { status: 404, url, headers: {}, body: new ArrayBuffer(0) };
  };
  // A source's module, as app/js/sources/README.md has one: everything through the fetch it is handed.
  const open = (id) => ({ fetch }) => {
    const read = async (url) => {
      const got = JSON.parse((await fetch(url)).text);
      if (got.fail) throw Object.assign(new Error('stand-in failure'), { code: got.fail });
      return got;
    };
    const at = (what, arg, part) => `standin://x/${id}/${what}/${encodeURIComponent(arg)}${part ? `?part=${part}` : ''}`;
    return {
      list: (kind, next) => read(at('list', kind, next)),
      search: (query, next) => read(at('search', query, next)),
      item: (ref) => read(at('item', ref)),
      pages: async (ref) => (await read(at('pages', ref))).values,
      page: (value) => fetch(value, { image: true }),
      cover: (value) => fetch(value, { image: true }),
      link: (ref) => `https://example.com/${id}/${encodeURIComponent(ref)}`,
      ...(spec.sources.find((s) => s.id === id).icon ? { icon: () => fetch(`standin://x/${id}/icon/`, { image: true }) } : {}),
      reads: (address) => {
        const url = new URL(address), [, own, ref, ...rest] = url.pathname.split('/');
        return url.hostname === 'example.com' && own === id && ref && !rest.length ? decodeURIComponent(ref) : null;
      },
    };
  };
  state.wiring = {
    registry: spec.sources.map((s) => ({
      id: s.id, name: s.name, hosts: [], lists: Object.keys(s.lists), search: !!s.search, signIn: false,
      pace: { interval: 0, jitter: 0, images: 4 }, load: async () => ({ default: open(s.id) }),
    })),
    transport: (id, { url }) => {
      state.requests.push(url);
      return answer(spec.sources.find((s) => s.id === id), url);
    },
  };
  for (const key of spec.holds || []) state.held(key);
  globalThis.__standIn = state;
}
