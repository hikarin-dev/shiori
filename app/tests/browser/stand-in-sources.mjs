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
// the tags japanese (a language), Manga (a category), "artist <i>" and action), the odd ones none; its single works'
// item carries details too (its page count, those tags of 0 with a rating, a Japanese title, a time posted).
// spec.sources[].counted: its lists' and searches' items carry a series' chapter count as their one detail
// (details: { numChapters }), as a source whose list says how many chapters each has.
// spec.sources[].seriesDetails: its series' item carries details as a built-in series' does (its authors as artists,
// its genres as tags: "writer one", "artist two", Drama, Healing).
// spec.sources[].manyTags: [index…]: those of its lists' detailed items carry 30 more tags ("theme <k>").
// spec.sources[].ratings: { <index>: rating }: those of its lists' detailed items carry that rating as a tag.
// spec.sources[].versions: { <language>: { <group>: [chapter number…] } }, its series' versions: the first language's
// chapters are the item's (ref "<item ref>#<language>-<group>-<number>"), another's are asked for by its language.
// spec.sources[].chapterThumbs: its series' chapters answer `thumbs` too (with `thumbs` below).
// spec.sources[].thumbs: { part }: its single works answer `thumbs` and give their pages' thumbnails `part` at a time
// (key "<id>:thumbs"): an odd page's a picture of its own (".../thumb/<ref>/<n>"), an even page's a 50×71 part of a
// sheet of four (".../sheet/<ref>/<sheet>").
// A series' chapters are listed from the first (chapterOrder), unless spec.lastFirst: then as the app does by itself.
// spec.sources[].shortId: its registry entry reads a short id from a ref (a made-up one: the ref's length, then its
// last three characters; "gamma-popular-0" is "15r-0"), which a card shows in place of the ref.
// spec.sources[].filters, .sorts: its search's and its lists' (a filter's `on`), declared as a registry entry does
// (app/js/sources/README.md); a search or a list asked with some ({ filters?, sort? }) has them at the end of each
// title, as "[<JSON>]" (a search's query may be empty: its count is search['']).
export const STAND_IN = 'globalThis.__standIn.wiring';

export const standIn = (page, spec) => page.evaluateOnNewDocument(install, spec);

function install(spec) {
  if (!spec.lastFirst && origin !== 'null' && !localStorage.getItem('shiori:chapterOrder')) localStorage.setItem('shiori:chapterOrder', '"asc"');
  const covers = new Map();
  const SIZES = { true: [320, 180], false: [200, 283], thumb: [50, 71], sheet: [200, 71] };
  const picture = (wide) => {
    if (!covers.has(wide)) {
      const [w, h] = SIZES[wide], c = new OffscreenCanvas(w, h), x = c.getContext('2d');
      x.fillStyle = wide === true ? '#2a6' : '#a62'; x.fillRect(0, 0, c.width, c.height);
      if (wide === 'sheet') for (let k = 0; k < 4; k++) { x.fillStyle = ['#36a', '#a36', '#3a6', '#aa3'][k]; x.fillRect(k * 50, 0, 50, 71); }
      covers.set(wide, c.convertToBlob({ type: 'image/png' }).then((b) => b.arrayBuffer()));
    }
    return covers.get(wide);
  };
  const DETAILS = (i) => ({ numPages: 20 + i, tags: [
    { type: 'language', name: 'japanese' }, { type: 'category', name: 'Manga' }, { type: 'artist', name: `artist ${i}` }, { type: 'tag', name: 'action' },
  ] });
  const detailed = (source, i) => {
    if (source.counted) return { details: { numChapters: source.chapters ?? 5 } };
    if (!source.details || i % 2) return {};
    const d = DETAILS(i);
    if (source.manyTags?.includes(i)) d.tags.push(...Array.from({ length: 30 }, (_, k) => ({ type: 'tag', name: `theme ${k}` })));
    if (source.ratings?.[i]) d.tags.push({ type: 'rating', name: source.ratings[i] });
    return { details: d };
  };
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
    if (what === 'cover' || what === 'page' || what === 'icon' || what === 'thumb' || what === 'sheet') {
      return { status: 200, url, headers: { 'content-type': 'image/png' }, body: await picture(what === 'thumb' || what === 'sheet' ? what : what === 'cover' && arg.includes('wide')) };
    }
    if (state.fail.has(key)) return json(url, { fail: state.codes[key] || 'unavailable' });
    const cover = (ref) => `standin://x/${id}/cover/${encodeURIComponent(ref)}`;
    if (what === 'list') {
      const { total, part: size } = source.lists[arg];
      const from = part * size, to = Math.min(total, from + size), how = new URL(url).searchParams.get('how');
      const items = Array.from({ length: Math.max(0, to - from) }, (_, k) => {
        const i = from + k, ref = `${id}-${arg}-${i}`;
        return { ref, title: `${source.name} ${arg} ${i}${how ? ` [${how}]` : ''}`, cover: cover(ref), ...detailed(source, i) };
      });
      return json(url, { items, next: to < total ? part + 1 : null });
    }
    if (what === 'search') {
      const n = source.search[arg.toLowerCase()] ?? 0, how = new URL(url).searchParams.get('how');
      return json(url, { items: Array.from({ length: n }, (_, i) => ({ ref: `${id}-found-${i}`, title: `${source.name} ${arg} ${i}${how ? ` [${how}]` : ''}`, cover: cover(`${id}-found-${i}`), ...detailed(source, i) })), next: null });
    }
    if (what === 'pages') {
      return json(url, { values: Array.from({ length: source.pages ?? 12 }, (_, i) => `standin://x/${id}/page/${encodeURIComponent(arg)}/${i + 1}`) });
    }
    if (what === 'thumbs') {
      const size = source.thumbs.part, total = source.pages ?? 12, from = part * size, to = Math.min(total, from + size);
      const at = (kind, n) => `standin://x/${id}/${kind}/${encodeURIComponent(arg)}/${n}`;
      return json(url, {
        items: Array.from({ length: Math.max(0, to - from) }, (_, k) => {
          const n = from + k + 1;
          return { page: n, picture: n % 2 ? at('thumb', n) : { picture: at('sheet', Math.ceil(n / 4)), x: ((n - 1) % 4) * 50, y: 0, w: 50, h: 71 } };
        }),
        next: to < total ? part + 1 : null,
      });
    }
    const versioned = (source, own, language) => ({ languages: Object.keys(source.versions),
      chapters: Object.entries(source.versions[language ?? Object.keys(source.versions)[0]]).flatMap(([group, numbers]) => numbers.map((n) => (
        { ref: `${own}#${language ?? Object.keys(source.versions)[0]}-${group}-${n}`, title: `Chapter ${n}`, number: n, language: language ?? Object.keys(source.versions)[0], groups: [group] })))
        .sort((a, b) => a.number - b.number) });
    if (what === 'item') {
      const own = arg.split('~')[0], single = own.startsWith('single');
      return json(url, {
        ...(own !== arg ? { ref: own } : {}), title: own, cover: cover(own), tags: ['Action', 'Drama'],
        ...(single ? { length: source.pages ?? 12 } : {}),
        ...(single && source.thumbs ? { thumbs: true } : {}),
        // (`works`: a single work's versions, each a work of its own: { ref: language })
        ...(source.works?.[own] ? { language: source.works[own], details: { numPages: source.pages, tags: [{ type: 'language', name: { ja: 'japanese', en: 'english' }[source.works[own]] }] }, others: Object.entries(source.works).filter(([ref]) => ref !== own).map(([ref, language]) => ({ ref, language })) } : {}),
        ...(single && source.details ? { details: { ...DETAILS(0), numPages: source.pages ?? 12, tags: [...DETAILS(0).tags, { type: 'rating', name: '4.5' }, { type: 'tag:female', name: 'glasses' }],
          japanese: `${own}の題`, posted: 1700000000 } } : {}),
        ...(!single && source.seriesDetails ? { details: { tags: [{ type: 'artist', name: 'writer one' }, { type: 'artist', name: 'artist two' },
          { type: 'tag', name: 'Drama' }, { type: 'tag', name: 'Healing' }] } } : {}),
        ...(single ? {} : source.versions ? versioned(source, own, new URL(url).searchParams.get('language')) : { chapters: Array.from({ length: source.chapters ?? 5 }, (_, i) => ({ ref: `${own}#${i}`, title: `Chapter ${i + 1}`, locked: (source.locked || []).includes(i), ...(source.chapterThumbs ? { thumbs: true, length: source.pages ?? 12 } : {}) })) }),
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
      list: (kind, next, how) => read(`${at('list', kind, next)}${how ? `${next ? '&' : '?'}how=${encodeURIComponent(JSON.stringify(how))}` : ''}`),
      search: (query, next, how) => read(`${at('search', query, next)}${how ? `${next ? '&' : '?'}how=${encodeURIComponent(JSON.stringify(how))}` : ''}`),
      item: (ref, { language } = {}) => read(at('item', ref) + (language ? `?language=${language}` : '')),
      ...(spec.sources.find((s) => s.id === id).thumbs ? { thumbs: (ref, next) => read(at('thumbs', ref, next)) } : {}),
      pages: async (ref) => (await read(at('pages', ref))).values,
      page: (value) => fetch(value, { image: true }),
      cover: (value) => fetch(value, { image: true }),
      link: (ref) => (spec.sources.find((s) => s.id === id).link === false ? null : `https://example.com/${id}/${encodeURIComponent(ref)}`),
      ...(spec.sources.find((s) => s.id === id).icon ? { icon: () => fetch(`standin://x/${id}/icon/`, { image: true }) } : {}),
      reads: (address) => {
        const url = new URL(address), [, own, ref, ...rest] = url.pathname.split('/');
        return url.hostname === 'example.com' && own === id && ref && !rest.length ? decodeURIComponent(ref) : null;
      },
    };
  };
  state.wiring = {
    registry: spec.sources.map((s) => ({
      id: s.id, name: s.name, hosts: [], lists: Object.keys(s.lists), search: !!s.search, signIn: false, filters: s.filters, layout: s.layout, sorts: s.sorts,
      pace: { interval: 0, jitter: 0, images: 4 }, load: async () => ({ default: open(s.id) }),
      ...(s.shortId ? { shortId: (ref) => `${String(ref).length}${String(ref).slice(-3)}` } : {}),
    })),
    transport: (id, { url }) => {
      state.requests.push(url);
      return answer(spec.sources.find((s) => s.id === id), url);
    },
  };
  for (const key of spec.holds || []) state.held(key);
  globalThis.__standIn = state;
}
