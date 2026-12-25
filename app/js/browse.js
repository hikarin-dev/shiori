// browse.js — the Browse page's one way to the app's built-in sources (sources/registry.js; the module
// interface: sources/README.md). Knows no source: it lists the registry's, loads a source's module when first
// asked, and hands it the three things it may use, a paced fetch, an HTML parser and a picture put back from
// pieces (picture.js), with its registry entry's `site` for a module that serves several sites.
//
// Each source has one gate for all of its requests (createGate): page loads one at a time, spaced by the
// source's pace; pictures a few at once; an answer asking for slower requests (429, or 503 with Retry-After)
// holds every request to the source until the time it names; a timeout, a network failure or a 5xx is tried
// again three times with back-off, any other 4xx never (a 401: the source wants the person signed in). Page loads of
// the same address with the same headers asked while one is out share it and its answer (or failure); one asked
// after it answered is asked anew. A list's and a search's answers are kept five minutes in memory. A source is
// reached only where Shiori Desktop fetches for this page: its own window (platform.js sourceFetch), or any other
// page whose library it keeps, over that connection (api.js sourceFetch: a page it serves, a site's tab), once it says
// it does (api.js sourceFetching: a site's page asks it); elsewhere there is none. A source is named
// in the app's language where its registry entry has a name for it (`names`), else by its `name`.
//
// The page lists these, then the sources installed in Shiori Desktop (browse-installed.js), anywhere the desktop app
// answers, then the sources a helper adds at run time (browse-helper.js: listed()), anywhere a helper answers; a
// helper's source named as an installed one is not listed (the installed one stands). An installed source or a
// helper's is asked through the desktop app or the helper alone, with the same calls, answers, codes and five-minute
// memory of lists and searches; its pages are never fetched here (pages() and page() are the built-in sources'
// alone). An installed source's items are read, its pages fetched by the desktop app (read(), leave()), and downloaded
// there too (submit-job.js); an unreleased one (a working folder's) says so in its name; one whose site the desktop
// app's window signs in to is offered its sign-in as a built-in source is (`signIn`, account()).
// A list's or a search's items may carry `details` (sources/README.md); a helper gives them where
// the page says it shows them. A source may declare filters, of its search or of its lists, and its search's orders
// (filtersOf, sortsOf); the page asks a search or a list with those it chose, and each set is kept as its own answer.
// A source may declare the kinds of tag its search takes (tagsOf); a search's tag terms (termsOf: the library's search
// box's `artist:"ann"`) go to those that take every kind among them, and are no search of one that doesn't.
//
// Every source is listed in the order Settings keeps (source-settings.js: those placed first, in that order, then the
// rest in the engine's own: the built-in ones, the installed ones, then the helper's), the same everywhere the page and
// Settings list them.
// A source turned off in Settings (source-settings.js) is not listed, nor are its lists or searches asked for, nor is a
// pasted address read as its item; whatever else is asked of it (the library's own galleries of it: reading, Download)
// is answered as before.
//
// Everything fails with a BackendError whose code the page says a line for:
//   unavailable  the source can't be reached now (or not from here)
//   throttled    the source kept asking for slower requests
//   not-found    no such source, list, item or page
//   sign-in      the source wants the person signed in
//   check        its site asks something of the person first, on the page of the site it carries (`page`)
//   changed      the source's answer no longer looks as expected
import { BackendError } from './backend-error.js';
import { rearrange } from './picture.js';
import { sourceFetch as windowFetch } from './platform.js';
import { sourceFetch as servedFetch, sourceFetching } from './api.js';
import { SOURCES } from './sources/registry.js';
import { helper as sideHelper } from './browse-helper.js';
import { installed as sideInstalled } from './browse-installed.js';
import { sourcesOff, sourcesOrder } from './source-settings.js';
import { getLang, t } from './i18n.js';

const CODES = new Set(['unavailable', 'throttled', 'not-found', 'sign-in', 'check', 'changed']);
const KEPT = 5 * 60_000;          // a list's or a search's answer
const PAGE_TIMEOUT = 20_000;
const IMAGE_TIMEOUT = 60_000;
const RETRIES = 3;
const BACKOFF = 2000;             // doubled each try
const HOLD = 30_000;              // a throttle that names no time
const ICON_MAX = 128 * 1024;      // a source's icon: anything larger is no icon
const TIMED_OUT = Symbol('timed out');

// A source's filters and its search's orders (sources/README.md), as the page may show them: what its registry entry
// (or its helper) declares, each filter one of KINDS with what that kind needs, anything else left out. A filter:
// { id, name, kind, on, options? ([{ id, name, hint? }]: a one-of's or a many-of's), default } (a one-of's an option, its
// first unless it names one; a many-of's some of them, none unless it names some; a toggle's false unless true; a text's
// ''; none, null, for the others), with `look`, `columns`, `of`, `min`, `max` as given, and a tags filter's `groups`
// ([{ id, name, options }]), `exclude`, `match` and `matchOut` (the ways it takes, its usual one first).
// `on`: where it applies, 'search' (the source's search) and the ids of the source's lists it filters; one that says
// none applies to the search. A name null (a filter's, an option's): one the page has a word for, as a list's.
const KINDS = new Set(['one', 'many', 'toggle', 'text', 'number', 'date', 'range', 'words', 'tags']);
const LOOKS = { one: ['segments', 'search'], many: ['search'] };
const named = (o) => (typeof o === 'string' && o ? { id: o, name: null }
  : o && typeof o === 'object' && o.id != null && o.id !== '' ? { id: String(o.id), name: o.name == null ? null : String(o.name) } : null);
const optionsOf = (given) => (Array.isArray(given) ? given : []).map((o) => { const it = named(o); return it && o.hint ? { ...it, hint: String(o.hint) } : it; }).filter(Boolean);
const unlike = (options) => new Set(options.map((o) => o.id)).size === options.length;
const waysOf = (given) => (Array.isArray(given) ? given.filter((w, i, all) => (w === 'all' || w === 'any') && all.indexOf(w) === i) : []);
/** Every option of a filter, whichever group it is in. */
export const optionsIn = (f) => f.groups?.flatMap((g) => g.options) ?? f.options ?? [];
export function filtersOf(declared) {
  const out = [];
  for (const f of Array.isArray(declared) ? declared : []) {
    if (!f || typeof f !== 'object' || f.id == null || f.id === '' || !KINDS.has(f.kind) || out.some((o) => o.id === String(f.id))) continue;
    const on = Array.isArray(f.on) ? [...new Set(f.on.map(String))] : ['search'];
    const filter = { id: String(f.id), name: f.name == null ? null : String(f.name), kind: f.kind, on };
    if (f.kind === 'one' || f.kind === 'many') {
      const options = optionsOf(f.options);
      const ids = options.map((o) => o.id);
      if (!options.length || !unlike(options)) continue;
      filter.options = options;
      filter.default = f.kind === 'one' ? (ids.includes(String(f.default)) ? String(f.default) : ids[0])
        : ids.filter((id) => (Array.isArray(f.default) ? f.default.map(String) : []).includes(id));
      if (LOOKS[f.kind].includes(f.look)) filter.look = f.look;
    } else if (f.kind === 'toggle' || f.kind === 'text') filter.default = f.kind === 'toggle' ? f.default === true : String(f.default ?? '');
    else filter.default = null;
    if (f.kind === 'tags') {
      filter.groups = (Array.isArray(f.groups) ? f.groups : []).map((g) => ({ ...named(g), options: optionsOf(g?.options) })).filter((g) => g.id && g.options.length);
      if (!filter.groups.length || !unlike(optionsIn(filter))) continue;
      Object.assign(filter, { exclude: f.exclude === true, match: waysOf(f.match), matchOut: f.exclude === true ? waysOf(f.matchOut) : [] });
    }
    if (Number.isInteger(f.columns) && f.columns > 0) filter.columns = f.columns;
    if (f.kind === 'number' || f.kind === 'range') Object.assign(filter, { of: ['year', ...(f.kind === 'range' ? ['date'] : [])].includes(f.of) ? f.of : 'number',
      ...(Number.isFinite(f.min) ? { min: f.min } : {}), ...(Number.isFinite(f.max) ? { max: f.max } : {}) });
    out.push(filter);
  }
  return out;
}
// Its search's orders ({ id, name }: name null for a kind the page has a word for, as a list's), the first the one the
// source's search keeps by itself.
export const sortsOf = (declared) => (Array.isArray(declared) ? declared : []).map(named).filter(Boolean)
  .filter((o, i, all) => all.findIndex((x) => x.id === o.id) === i);
/** The rows `filters` stand in: the source's own layout ([[id] or [id, id], …]) of those there, then each it doesn't place on a row of its own. */
export function rowsOf(filters, layout) {
  const at = new Map(filters.map((f) => [f.id, f]));
  const take = (id) => { const f = at.get(id); at.delete(id); return f; };
  const rows = (Array.isArray(layout) ? layout : []).map((row) => (Array.isArray(row) ? row : []).map((id) => take(String(id))).filter(Boolean)).filter((row) => row.length);
  return [...rows, ...[...at.values()].map((f) => [f])];
}

// A day as it is written, and a number the filter `f` takes (one past its least or its most is that); else undefined.
const dayIn = (v) => (/^\d{4}-\d\d-\d\d$/.test(String(v ?? '').trim()) && !Number.isNaN(Date.parse(String(v).trim())) ? String(v).trim() : undefined);
const numberIn = (f, v) => {
  const n = v == null || String(v).trim() === '' ? NaN : Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.max(n, f.min ?? 0), f.max ?? Infinity) : undefined;
};
const orNone = (o) => { const kept = Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)); return kept.length ? Object.fromEntries(kept) : undefined; };
// What the kinds with a value of more than one part take of what is given: themselves ({ from, to }, { in, out, … }), or
// the strings the address has of them (writtenOf).
function rangeIn(f, raw) {
  const said = typeof raw === 'object' && !Array.isArray(raw) ? raw : (() => { const [from, to] = String([raw].flat()[0] ?? '').split('..'); return { from, to }; })();
  const [from, to] = [said.from, said.to].map((v) => (f.of === 'date' ? dayIn(v) : numberIn(f, v)));
  return orNone(from !== undefined && to !== undefined && from > to ? { from: to, to: from } : { from, to });
}
function tagsIn(f, raw) {
  const said = typeof raw === 'object' && !Array.isArray(raw) ? raw : (() => {
    const words = [raw].flat().map(String), way = (key) => words.find((w) => w.startsWith(key))?.slice(key.length);
    return { in: words.filter((w) => !/^-|:/.test(w)), out: words.filter((w) => w.startsWith('-')).map((w) => w.slice(1)), match: way('match:'), matchOut: way('matchOut:') };
  })();
  const ids = optionsIn(f).map((o) => o.id), out = f.exclude ? ids.filter((id) => said.out?.includes(id)) : [], within = ids.filter((id) => said.in?.includes(id) && !out.includes(id));
  if (!within.length && !out.length) return undefined;
  const way = (ways, chosen, value) => (chosen.length && ways.slice(1).includes(value) ? value : undefined);
  return orNone({ in: within, out, match: way(f.match, within, said.match), matchOut: way(f.matchOut, out, said.matchOut) });
}
const wordsIn = (raw) => { const words = [raw].flat().map((w) => String(w).trim()).filter(Boolean); return words.length ? [...new Set(words)] : undefined; };
const NEWER = { number: (f, raw) => numberIn(f, [raw].flat()[0]), date: (f, raw) => dayIn([raw].flat()[0]), range: rangeIn, words: (f, raw) => wordsIn(raw), tags: tagsIn };

// The values the page gives for `filters` (by a filter's id: as they are, or as the address has them, a list of strings),
// kept where they are one of the filter's and not its default: a one-of's option, a many-of's options (in its order), a
// toggle's boolean, a text's words trimmed, a number, a day ('2025-01-31'), a range's { from?, to? }, words as a list, a
// tags filter's { in?, out?, match?, matchOut? } (a way only where it isn't the usual one).
// What a search is asked with, and what the page counts as set.
export function valuesOf(filters, given) {
  const out = {};
  for (const f of filters) {
    const raw = given?.[f.id];
    if (raw == null) continue;
    if (NEWER[f.kind]) {
      const value = NEWER[f.kind](f, raw);
      if (value !== undefined) out[f.id] = value;
      continue;
    }
    const list = (Array.isArray(raw) ? raw : [raw]).map((v) => (typeof v === 'boolean' ? v : String(v)));
    const value = f.kind === 'one' ? (f.options.some((o) => o.id === list[0]) ? list[0] : undefined)
      : f.kind === 'many' ? f.options.map((o) => o.id).filter((id) => list.includes(id))
      : f.kind === 'toggle' ? list[0] === true || ['1', 'true', 'on'].includes(String(list[0]))
      : String(list[0] ?? '').trim();
    if (value !== undefined && JSON.stringify(value) !== JSON.stringify(f.default)) out[f.id] = value;
  }
  return out;
}

/** Values (valuesOf) as the address has them: a list of strings each, a range as `from..to`, a tag left out as `-id`. */
export const writtenOf = (values) => Object.fromEntries(Object.entries(values).map(([id, v]) => [id,
  Array.isArray(v) ? v : typeof v === 'boolean' ? [v ? '1' : '0'] : typeof v !== 'object' ? [String(v)]
    : 'from' in v || 'to' in v ? [`${v.from ?? ''}..${v.to ?? ''}`]
    : [...(v.in ?? []), ...(v.out ?? []).map((one) => `-${one}`), ...['match', 'matchOut'].filter((key) => v[key]).map((key) => `${key}:${v[key]}`)]]));

// The kinds of tag a source's search may take, in the library's types (sources/README.md), and the key the library's
// search box writes each as (`female:"…"` for tag:female, search-field.js).
export const TAG_TYPES = ['tag', 'artist', 'group', 'parody', 'character', 'tag:female', 'tag:male', 'language'];
const KEY_TYPE = new Map(TAG_TYPES.map((type) => [type.replace(/^tag:/, ''), type]));
/** The kinds of tag a source declares its search takes, those of TAG_TYPES, in that order. */
export const tagsOf = (declared) => TAG_TYPES.filter((type) => Array.isArray(declared) && declared.includes(type));
/** A search's text as the library's search box holds it: its tag terms (`key:"name"`, a key of TAG_TYPES: a type, or
 * female / male) as { type, name } (the name lower-cased, as the box makes them; each once), and the rest, its words
 * (the text as typed where it has no term).
 * @param {string} query @returns {{ words: string, tags: { type: string, name: string }[] }} */
export function termsOf(query) {
  const tags = [];
  const text = String(query ?? '');
  const words = text.replace(/(^|\s)([a-z]+(?::(?:fe)?male)?):"([^"]+)"(?=\s|$)/gi, (m, pre, key, name) => {
    const type = KEY_TYPE.get(key.toLowerCase()) ?? (TAG_TYPES.includes(key.toLowerCase()) ? key.toLowerCase() : null);
    const value = name.trim().toLowerCase();
    if (!type || !value) return m;
    if (!tags.some((tg) => tg.type === type && tg.name === value)) tags.push({ type, name: value });
    return pre;
  });
  return { words: tags.length ? words.replace(/\s+/g, ' ').trim() : text, tags };
}

// The picture's type, from its first bytes (a source may label one wrongly, or answer a page in its place).
function imageType(bytes) {
  const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 4) === '\x89PNG') return 'image/png';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 12) === 'ftypavif' || ascii(4, 12) === 'ftypavis') return 'image/avif';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';   // (a site's icon)
  return null;
}

// A source's gate: `request(url, { image, headers })` through `transport(id, { url, headers })`.
function createGate(id, { interval, jitter, images }, { transport, now, wait, random }) {
  let line = Promise.resolve(), next = 0, hold = 0, active = 0;
  const queued = [];
  const out = new Map();   // a page load's address and headers → its answer, while it is out
  const retryAt = (value) => {
    const seconds = Number(value);
    const at = value != null && value !== '' && Number.isFinite(seconds) ? now() + seconds * 1000 : Date.parse(value ?? '');
    return Number.isFinite(at) && at > now() ? at : now() + HOLD;
  };

  async function send(url, headers, image) {
    for (let tries = 0; ; tries++) {
      for (let delay; (delay = Math.max(hold, image ? 0 : next) - now()) > 0;) await wait(delay);
      if (!image) next = now() + interval + Math.floor(random() * jitter);
      const answer = await Promise.race([
        Promise.resolve().then(() => transport(id, { url, headers })).catch((error) => ({ error })),
        wait(image ? IMAGE_TIMEOUT : PAGE_TIMEOUT).then(() => TIMED_OUT),
      ]);
      let code, why, again = true;
      if (answer === TIMED_OUT) [code, why] = ['unavailable', 'timed out'];
      else if (answer.error) [code, why] = ['unavailable', String(answer.error?.message || answer.error)];
      else if (answer.status === 429 || (answer.status === 503 && answer.headers?.['retry-after'])) {
        hold = Math.max(hold, retryAt(answer.headers?.['retry-after']));
        [code, why] = ['throttled', 'the source asked for slower requests'];
      } else if (answer.status >= 500 || answer.status === 408) [code, why] = ['unavailable', `HTTP ${answer.status}`];
      else if (answer.status < 200 || answer.status > 299) {
        [code, why, again] = [{ 401: 'sign-in', 404: 'not-found', 410: 'not-found' }[answer.status] || 'unavailable', `HTTP ${answer.status}`, false];
      } else if (!image) return { url: answer.url, headers: answer.headers || {}, text: new TextDecoder().decode(answer.body) };
      else {
        const type = imageType(answer.body);
        if (type) return { bytes: answer.body, type };
        [code, why] = ['changed', 'the source sent something that is not a picture'];
      }
      if (!again || tries >= RETRIES) throw new BackendError(code, `${url}: ${why}`);
      if (hold <= now()) await wait(BACKOFF * 2 ** tries);
    }
  }

  return function request(url, { image = false, headers = {} } = {}) {
    if (!image) {
      const key = JSON.stringify([url, Object.entries(headers).sort()]);
      if (out.has(key)) return out.get(key);
      const run = line.then(() => send(url, headers, false));
      line = run.catch(() => {});
      out.set(key, run);
      run.finally(() => out.delete(key)).catch(() => {});
      return run;
    }
    return (async () => {
      if (active >= images) await new Promise((resolve) => queued.push(resolve));
      else active++;
      try { return await send(url, headers, true); } finally {
        if (queued.length) queued.shift()();
        else active--;
      }
    })();
  };
}

// A picture a helper gave as a data: address, as { bytes, type }.
function pictureOf(answer) {
  const [, b64] = /^data:[^,;]*;base64,(.*)$/s.exec(String(answer?.dataUrl ?? '')) ?? [];
  const bytes = b64 == null ? null : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
  const type = bytes && imageType(bytes);
  if (!type) throw new BackendError('changed', 'the helper sent something that is not a picture');
  return { bytes, type };
}

// The engine over `registry` (SOURCES' shape), reaching the network through `transport` (null: nowhere), and over
// `installed`'s sources (browse-installed.js; null: none) and `helper`'s (browse-helper.js; null: none). `fetching`, where whether `transport` carries requests for this
// page is learnt later: { offered() → true, false, or null while still asked, watch(cb) → its stop } (api.js
// sourceFetching); null: it does. `lang()`: the app's language now (i18n.js; never <html lang>, which a page translator
// rewrites). `off`: the sources turned off, `order`: their order (source-settings.js's: ids() and watch(cb); null:
// none).
export function createBrowse({
  registry, transport, fetching = null, html = (text) => new DOMParser().parseFromString(text, 'text/html'), picture = rearrange,
  now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), random = Math.random,
  lang = getLang, installed = sideInstalled, helper = sideHelper, off = sourcesOff, order = sourcesOrder,
}) {
  const opened = new Map();   // source id → its module's calls (a promise)
  const kept = new Map();     // list or search key → { at, answer }
  const nameOf = (entry) => entry.names?.[lang()] ?? entry.name;
  // Its lists as { id, name }: a kind the page has a word for (name null), or a list the source names itself.
  const listsOf = (entry) => entry.lists.map((l) => (typeof l === 'string' ? { id: l, name: null } : { id: String(l.id), name: String(l.name) }));
  // Whether the built-in sources are reached from here now.
  const here = () => !!transport && (!fetching || fetching.offered() === true);

  const entryOf = (id) => {
    if (!here()) throw new BackendError('unavailable', 'no built-in source can be reached from here');
    const entry = registry.find((s) => s.id === id);
    if (!entry) throw new BackendError('not-found', `no source ${id}`);
    return entry;
  };
  const open = (entry) => {
    if (!opened.has(entry.id)) {
      const fetch = createGate(entry.id, entry.pace, { transport, now, wait, random });
      const calls = entry.load().then((m) => m.default({ fetch, html, picture }, entry.site));
      calls.catch(() => opened.delete(entry.id));
      opened.set(entry.id, calls);
    }
    return opened.get(entry.id);
  };
  // A call of the source's module; whatever it throws leaves as a BackendError.
  async function call(id, name, ...args) {
    try {
      return await (await open(entryOf(id)))[name](...args);
    } catch (e) {
      throw failure(id, name, e);
    }
  }
  const failure = (id, name, e) => (e instanceof BackendError ? e
    : Object.assign(new BackendError(CODES.has(e?.code) ? e.code : 'changed', `${id} ${name}: ${e?.message || e}`), e?.page ? { page: e.page, ...(e.inBrowser ? { inBrowser: true } : {}) } : {}));
  // A call for source `id`: of its module, or of the desktop app or the helper for one of their sources.
  async function ask(id, name, ...args) {
    const provider = providerOf((await described(id)).id);
    if (!provider) return call(id, name, ...args);
    try {
      return await provider.call(id, name, args);
    } catch (e) {
      throw failure(id, name, e);
    }
  }
  // What its lists and its search may be asked with: its filters, each `on` only where it can apply (its search, where
  // it searches; its own lists), and its search's orders (none where it doesn't search).
  const asking = (entry) => {
    const where = new Set([...(entry.search ? ['search'] : []), ...listsOf(entry).map((l) => l.id)]);
    const filters = filtersOf(entry.filters).map((f) => ({ ...f, on: f.on.filter((w) => where.has(w)) })).filter((f) => f.on.length);
    return { filters, ...(Array.isArray(entry.layout) ? { layout: entry.layout } : {}), sorts: entry.search ? sortsOf(entry.sorts) : [], tags: entry.search ? tagsOf(entry.tags) : [] };
  };
  // What a list or the search (`where`) is asked with of `how`: the values of those of `filters` that apply there,
  // where they are not their defaults, and an order of `sorts` but the first; { filters?, sort? }.
  const chosen = (filters, sorts, how, where) => {
    const values = valuesOf(filters.filter((f) => f.on.includes(where)), how?.filters);
    const sort = sorts.slice(1).some((o) => o.id === how?.sort) ? how.sort : null;
    return { ...(Object.keys(values).length ? { filters: values } : {}), ...(sort ? { sort } : {}) };
  };
  // A list's or a search's answer (`name` 'list' or 'search', `first` its kind or its query): a built-in module's
  // (first, next, asked?), an installed one's or a helper's (first, next, details?, asked?: details told where the page
  // shows them, or the ref of the one card they are asked for), each set of them kept as an answer of its own.
  const answered = (source, name, first, next, details, asked) => {
    const told = details && theirs(source.id) ? [details] : [];
    const args = !Object.keys(asked).length ? told : theirs(source.id) ? [told.length ? details : false, asked] : [asked];
    return remembered(JSON.stringify([source.id, name, first, next, ...told, ...(args.length > told.length ? [asked] : [])]),
      () => ask(source.id, name, first, next, ...args));
  };
  const reached = () => (here() ? registry.map((entry) => ({ id: entry.id, name: nameOf(entry), lists: listsOf(entry), search: !!entry.search, signIn: !!entry.signIn, ...asking(entry) })) : []);
  // The installed sources and the helper's the page lists (none named as a built-in one is, nor a helper's as an
  // installed one is); which of the two `id` is one of (null: neither), and whether it is one of either.
  const own = (s) => !registry.some((e) => e.id === s.id);
  const installedListed = () => (installed ? installed.sources().filter(own) : []);
  const helped = () => (helper ? helper.sources().filter((s) => own(s) && !installedListed().some((i) => i.id === s.id)) : []);
  const providerOf = (id) => (installedListed().some((s) => s.id === id) ? installed : helped().some((s) => s.id === id) ? helper : null);
  const theirs = (id) => !!providerOf(id);
  const isOff = (id) => !!off?.ids().includes(id);
  // (In Settings' order: a source not placed there after the ones that are, in this order.)
  const ordered = (list) => {
    const placed = order?.ids() ?? [];
    const at = (s) => { const i = placed.indexOf(s.id); return i < 0 ? placed.length : i; };
    return list.map((s, i) => [at(s), i, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , s]) => s);
  };
  // (`detailsApart`: its lists' and searches' details come by an ask of their own, list() and search() below; an
  // installed source's where it says so; 'each', an ask a card, where it says each costs it a request. `signIn`: an installed source's where the desktop app's window signs in to it. `languages`: its series may be in several, each a version.)
  const provided = (s) => ({ id: s.id, name: s.name, lists: listsOf(s), search: !!s.search, signIn: false, detailsApart: s.detailsApart === 'each' ? 'each' : true, ...(s.languages === true ? { languages: true } : {}), ...asking(s) });
  // `legacy`: it isn't an installed source, but one from before them (the app's own, or the helper's own).
  const all = () => ordered([...reached().map((s) => ({ ...s, legacy: true })),
    ...installedListed().map((s) => ({ ...provided(s), name: s.unreleased ? t('browse.unreleased', { source: nameOf(s) }) : nameOf(s),
      detailsApart: s.detailsApart === 'each' ? 'each' : !!s.detailsApart, signIn: s.signIn === true })),
    ...helped().map((s) => ({ ...provided(s), ...(s.installed ? {} : { legacy: true }) }))]);
  // Source `id`'s entry or the desktop app's or the helper's word for it, once their first words are in where it is
  // none of them (yet).
  async function described(id) {
    if (!registry.some((e) => e.id === id) && !theirs(id)) await Promise.all([installed?.heard(), helper?.heard()]);
    return [...installedListed(), ...helped()].find((s) => s.id === id) ?? entryOf(id);
  }
  // A list's or a search's answer, kept KEPT.
  async function remembered(key, ask) {
    for (const [k, v] of kept) if (now() - v.at >= KEPT) kept.delete(k);
    const hit = kept.get(key);
    if (hit) return hit.answer;
    const answer = await ask();
    kept.set(key, { at: now(), answer });
    return answer;
  }

  return {
    // Who supplies a gallery's `source`: one of these built-in sources — { id, name, reachable } (`reachable`: this
    // window can fetch for it; its name is shown wherever the app runs) — or not (null: a helper's source, or none's).
    // The one place the app asks it (sites.js, services.js, the download job).
    builtIn(source) {
      const entry = registry.find((s) => s.id === String(source ?? ''));
      return entry ? { id: entry.id, name: nameOf(entry), reachable: here() } : null;
    },
    // What stands for a built-in source's item or chapter `ref` wherever the app shows an id (a card's `#…`, a
    // chapter's row, a job's line): the source's own short one (its registry entry's `shortId`), never a whole
    // address; an installed source's, as its answer gave it; the ref itself where the source reads none from it, or is
    // a helper's (a helper's refs are its site's short ids already). Asks nothing, and needs no module loaded.
    shortId(source, ref) {
      const text = String(ref ?? ''), id = String(source ?? '');
      try { return String(registry.find((s) => s.id === id)?.shortId?.(text) || installed?.shortId(id, text) || text); } catch { return text; }
    },
    // The built-in sources this window reaches (what the app's own reading and downloading work on).
    sources: reached,
    // Every source the page could list, turned off or not: those, then the installed ones, then the helper's, in
    // Settings' order (what Settings lists).
    all,
    // Every source the page lists: those not turned off.
    listed: () => all().filter((s) => !isOff(s.id)),
    // Whether the desktop app's first word on its installed sources or the helper's is still awaited (the helper's:
    // none kept from before), or whether the built-in sources are reached from here; `cb()` on every change of all(),
    // listed() or pending(), until the returned stop.
    pending: () => !!installed?.pending() || !!helper?.pending() || (!!transport && !!fetching && fetching.offered() === null),
    watch: (cb) => {
      const offs = [installed?.watch(cb), helper?.watch(cb), fetching?.watch(cb), off?.watch(cb), order?.watch(cb)];
      return () => { for (const stop of offs) stop?.(); };
    },
    // `details`: the page shows its items' details (a list's or a search's grid). A helper is told so, and may spend
    // requests more on them, so its part is asked twice where they show (a source listed with `detailsApart`): without,
    // for its cards, which wait for nothing else (the answer its row was shown from, where one is kept), then with, for
    // their details; one listed with `detailsApart` 'each' is asked a card at a time (`details` the card's ref: its part
    // answers with that card alone), so each shows as soon as it is known. A built-in module gives what its answer carries whether or not, so it is never asked twice.
    // `how`: { filters } the page chose (values as valuesOf takes them), handed on as { filters } where they are the
    // list's own (`on` it) and not their defaults: a built-in module's list(kind, next, how), a helper's
    // list(kind, next, details, how).
    async list(id, kind, next = null, details = false, how = {}) {
      const source = isOff(id) ? null : await described(id);
      if (!source || !listsOf(source).some((l) => l.id === kind)) throw new BackendError('not-found', `${id} has no list ${kind}`);
      return answered(source, 'list', kind, next, details, chosen(asking(source).filters, [], how, kind));
    },
    // `how`: { filters, sort } the page chose (filters' values as valuesOf takes them; sort one of the search's
    // orders), handed on as { filters?, sort? } where they are the search's and not its defaults: a built-in module's
    // search(query, next, how), a helper's search(query, next, details, how). The query's tag terms (termsOf) go as
    // `how.tags`, its words as the query, to a source whose search takes every kind among them; one that doesn't is
    // not asked, and found nothing. The query may be empty where how is not (a filtered browse, a search of tags).
    async search(id, query, next = null, details = false, how = {}) {
      const source = isOff(id) ? null : await described(id);
      if (!source?.search) throw new BackendError('not-found', `${id} has no search`);
      const { filters, sorts, tags: takes } = asking(source);
      const { words, tags } = termsOf(query);
      if (!tags.every((tg) => takes.includes(tg.type))) return { items: [], next: null };
      return answered(source, 'search', words, next, details, { ...chosen(filters, sorts, how, 'search'), ...(tags.length ? { tags } : {}) });
    },
    // The lists and searches of source `id` (null: of every one listed) are asked of it again, not answered from what is
    // kept here or by who runs it (one that doesn't know the call answers as it would have).
    async refresh(id = null) {
      const wanted = all().filter((s) => (id === null ? !isOff(s.id) : s.id === id)).map((s) => s.id);
      for (const key of [...kept.keys()]) if (wanted.includes(JSON.parse(key)[0])) kept.delete(key);
      await Promise.all(wanted.filter(theirs).map((s) => ask(s, 'refresh').catch(() => {})));
    },
    // Whether pages of what is read from here are fetched by the app (its own sources' here, installed ones' in the
    // desktop app), and not by a helper: what Settings' preloading is of.
    fetchesPages: () => here() || installedListed().length > 0,
    // An item, with its `ref`: the module's own lasting one where it answers one, else the one it was asked by. With
    // `language` (one of the item's `languages`), a series' chapters in that language, not the ones chosen; with none chosen,
    // those of the one read first, the app's own before others.
    async item(id, ref, { language = null } = {}) {
      const answer = await ask(id, 'item', ref, language ? { language } : { first: lang() });
      return { ...answer, ref: String(answer?.ref ?? ref) };
    },
    // A single work's pages' thumbnails, a part at a time (`next` from the part before; null: the first), kept as a list
    // is: { items: [{ page, picture }], next }, a picture a cover's value or { picture, x, y, w, h }, the part of a sheet.
    // Not found where the source gives none.
    async thumbs(id, ref, next = null) {
      if (!theirs((await described(id)).id) && typeof (await open(entryOf(id))).thumbs !== 'function') throw new BackendError('not-found', `${id} has no thumbnails`);
      return remembered(JSON.stringify([id, 'thumbs', ref, next]), () => ask(id, 'thumbs', ref, next));
    },
    // Who is signed in to the source's site, as its module asks the site: { name } (name '' where the site doesn't
    // say), or null when no one is. Null without asking for a source with no sign-in (its registry entry's), or whose
    // module can't tell. An installed source's is asked of the desktop app where it signs in there.
    async account(id) {
      if (!registry.some((e) => e.id === id)) {
        const source = await described(id);
        if (providerOf(source.id) === installed) {
          if (!source.signIn) return null;
          const who = await ask(id, 'account');
          return who ? { name: String(who.name ?? '') } : null;
        }
      }
      const entry = entryOf(id);
      if (!entry.signIn || typeof (await open(entry)).account !== 'function') return null;
      const who = await call(id, 'account');
      return who ? { name: String(who.name ?? '') } : null;
    },
    pages: (id, ref) => call(id, 'pages', ref),
    page: (id, value) => call(id, 'page', value),
    async cover(id, value) {
      const answer = await ask(id, 'cover', value);
      return helper && providerOf(id) === helper ? pictureOf(answer) : answer;
    },
    // A built-in source's own icon, { bytes, type } as served, through its gate; not-found where its module offers
    // none. A picture past ICON_MAX is refused.
    async icon(id) {
      let calls;
      try { calls = await open(entryOf(id)); } catch (e) { throw failure(id, 'icon', e); }
      if (typeof calls.icon !== 'function') throw new BackendError('not-found', `${id} has no icon`);
      const answer = await call(id, 'icon');
      if (!(answer?.bytes?.byteLength <= ICON_MAX)) throw new BackendError('changed', `${id} icon: no picture of an icon's size`);
      return answer;
    },
    // Whether the desktop app runs source `id` installed here, once its first word on them is in: a gallery of it has
    // its pages fetched there (read(), leave()), never by this page or a helper.
    async runsInstalled(id) {
      if (!installed) return false;
      await installed.heard();
      return installedListed().some((s) => s.id === String(id ?? ''));
    },
    // The sources installed there, { id: name }, for what is drawn before anything can be waited for (sites.js); null
    // while their first word is awaited.
    installedNames: () => (!installed ? {} : installed.pending() ? null : Object.fromEntries(installedListed().map((s) => [s.id, nameOf(s)]))),
    // An installed source's: how many pages its item or chapter `ref` has (its page list's); gallery `gid` of it read
    // at page `page`, the desktop app fetching and storing the pages around it from now on; the reader gone from it.
    length: (id, ref) => ask(id, 'length', ref),
    // (`ahead`: how many pages each way, or 'all'.)
    read: (id, gid, page, ahead) => ask(id, 'read', String(gid), Number(page), ahead),
    leave: (id, gid) => ask(id, 'leave', String(gid)),
    // The qualities source `id`'s pictures come in, for a download of gallery `gid` (null: one not made yet), asked anew:
    // { options: [{ id, name }], best first, `chosen`: the one for every download (null: asked each time), `held`: the one
    // the gallery's pages are in (null: it has none) }; null where there is no choice. And one chosen for every download.
    async quality(id, gid = null) {
      const source = id ? await described(String(id)).catch(() => null) : null;
      if (!source?.quality || !theirs(source.id)) return null;
      const answer = await ask(source.id, 'quality', gid == null ? null : String(gid));
      const options = (answer?.options ?? []).map((o) => ({ id: String(o.id), name: nameOf(o) }));
      return options.length > 1 ? { options, chosen: answer.chosen ?? null, held: answer.held ?? null } : null;
    },
    chooseQuality: (id, quality) => ask(String(id), 'quality', null, quality),
    // The address of item or chapter `ref`'s own page at the source, or null when its module offers none.
    async link(id, ref) {
      if (theirs((await described(id)).id)) return (await ask(id, 'link', ref)) || null;
      return typeof (await open(entryOf(id))).link === 'function' ? (await call(id, 'link', ref)) || null : null;
    },
    // Whose item `address` (a page of it at its source's site) is: { source, ref }, from the first module that reads it
    // as one of its own, else the desktop app's word for one of its installed sources, else the helper's for one of
    // its; null when none does, the one that does is turned off, or `address` is no absolute address. Asks no source
    // anything.
    async reads(address) {
      const text = String(address ?? '').trim();
      if (!URL.canParse(text)) return null;
      for (const entry of here() ? registry.filter((e) => !isOff(e.id)) : []) {
        try {
          const calls = await open(entry);
          const ref = typeof calls.reads === 'function' ? await calls.reads(text) : null;
          if (ref) return { source: entry.id, ref: String(ref) };
        } catch { /* a module that can't read it: not its own */ }
      }
      for (const [provider, listed] of [[installed, installedListed], [helper, helped]]) {
        if (!listed().some((s) => !isOff(s.id))) continue;
        const read = await provider.call(null, 'reads', [text]).catch(() => null);
        if (read?.ref != null && providerOf(String(read.source)) === provider && !isOff(String(read.source))) return { source: String(read.source), ref: String(read.ref) };
      }
      return null;
    },
  };
}

export const { builtIn, shortId, sources, all, listed, pending, watch, list, search, item, thumbs, account, pages, page, cover, icon, runsInstalled, installedNames, length, refresh, fetchesPages, read, leave, quality, chooseQuality, link, reads } = createBrowse({ registry: SOURCES, transport: windowFetch || servedFetch, fetching: windowFetch ? null : sourceFetching });
