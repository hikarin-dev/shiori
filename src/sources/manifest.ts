// manifest.ts — a manifest read as data: whether it fits the schema (package.md), what a family's site takes
// from its family, and the few things worked out from it (the library's numbers where it gives none, what it
// asks of a host).
import { either, exactly, faults, flag, json, list, number, object, record, text, word, type Check, type Fault } from './shape.ts';
import { declaredHosts, httpsAddress, patternFault } from './hosts.ts';
import { holes, templateFault } from './templates.ts';
import { versionIn } from './version.ts';
import {
  CALLS, CATEGORIES, DIRECTIONS, FILTER_KINDS, MEASURES, NEWER_KINDS, RATINGS, ROLES, SETTING_KINDS, SIGN_KINDS, SOURCE_HEADERS, SPEC, TAG_KINDS, UNLOCKS,
  type Auth, type Bucket, type Filter, type Json, type Manifest, type Need, type Pace, type Rates, type Scope, type Setting, type Words,
} from './types.ts';

/** A fault of the manifest, with the spec point it breaks. */
export interface ManifestFault extends Fault { point: string }

export const ID = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const LANG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
// An id of the source's own (a list, a filter, an option, a setting, a page, a route) is one word: a site's own
// value written with an underscore ('on_hiatus') is one, as it is.
const NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const HEADER = /^[a-z][a-z0-9-]*$/;
// A cookie's name, as a Set-Cookie header writes one (RFC 6265, a token).
const COOKIE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const WORD = /^[a-z][a-z0-9]*(?: [a-z0-9]+){0,3}$/;   // a word of one of the model's lists: 'manga', 'artist cg'

const lang = text({ fits: LANG, says: 'is a language code, such as "en" or "ja-Latn"' });
const name = text({ max: 80 });
const names = record(name, LANG);
const id = text({ fits: NAME, says: 'is a short id in lower case' });
const address: Check = (value, at, out) => { if (!httpsAddress(value)) out.push({ at, says: 'is an https address' }); };
const hostPattern: Check = (value, at, out) => { const fault = patternFault(value); if (fault) out.push({ at, says: fault }); };
const template: Check = (value, at, out) => { const fault = templateFault(value); if (fault) out.push({ at, says: fault }); };
const status = number({ whole: true, min: 100, max: 599 });
const header = text({ fits: HEADER, says: 'is a header name in lower case' });
const named = (more: Record<string, Check> = {}) => object({ id, name, ...more }, { names });
const option = either(id, named());
const modelWord = text({ max: 40, fits: WORD, says: 'is a word in lower case, as "artist cg"' });
const declared = list(object({ id: modelWord, name }, { names }), { min: 1 });

const basis = either(
  object({ from: either(exactly('published'), exactly('reference')), url: address }),
  object({ from: exactly('measured'), date: text({ fits: /^\d{4}-\d{2}-\d{2}$/, says: 'is a date, as 2026-12-10' }) }),
  object({ from: exactly('default') }),
);
const pace = object({ basis }, {
  interval: number({ whole: true, min: 0 }), jitter: number({ whole: true, min: 0 }),
  images: number({ whole: true, min: 1, max: 16 }), concurrency: number({ whole: true, min: 1, max: 16 }),
});
const buckets = list(object({ match: text(), basis }, {
  method: word(['GET', 'POST']), path: template,
  interval: number({ whole: true, min: 1 }), perMinute: number({ min: 0.1 }),
  hold: object({ remaining: header, resume: header }),
}));
const hostRule = object({ host: hostPattern }, {
  referer: address,
  origin: text({ fits: /^https:\/\/[^/]+$/, says: 'is an origin, as https://example.org' }),
  session: flag,
  as: word(['browser', 'client']),
  retry: object({ on: list(status, { min: 1 }), wait: number({ whole: true, min: 0, max: 60000 }), times: number({ whole: true, min: 1, max: 5 }) }),
  sees: list(header, { min: 1 }),
});
// A mark a package carries for a site with no icon of its own.
const MARK = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/;
const sign = object({ is: word(SIGN_KINDS) }, {
  on: list(hostPattern, { min: 1 }),
  status: either(status, list(status, { min: 1 })),
  header, value: text(), text: text(), empty: exactly(true), redirect: template,
  wait: either(number({ min: 0 }), object({ header })), page: either(address, exactly('{url}')),
});
// The requests a token goes on: a host pattern, one with a path's start (as a bucket's `match`), or that with a method and
// a path's pattern (a Scope).
const scope = object({ match: text() }, { method: word(['GET', 'POST']), path: template });
const token = object({ from: id, on: list(either(text(), scope), { min: 1 }), refused: list(status, { min: 1 }) }, { param: text(), header });
const sitePage = object({ name: id, url: address }, {
  run: text({ fits: /^[A-Za-z_$][A-Za-z0-9_$]*$/, says: 'is a function name' }),
  at: word(['start', 'ready']), routes: list(id, { min: 1 }), earns: either(exactly('session'), token), hosts: list(hostPattern, { min: 1 }),
  check: exactly(true),
});
const refRule = object({}, { shape: template, of: template, link: template, reads: list(template, { min: 1 }), short: template });
const choice = either(id, object({ id, name }, { names, hint: text({ max: 80 }) }));
const modes = list(word(['all', 'any']), { min: 1, max: 2 });
const filter = object({ id, kind: word(FILTER_KINDS) }, {
  name, names, on: list(id, { min: 1 }), options: list(choice, { min: 1 }), default: json,
  look: word(['segments', 'search']), columns: number({ whole: true, min: 1, max: 6 }), of: word(MEASURES), min: number(), max: number(),
  groups: list(object({ id, name, options: list(choice, { min: 1 }) }, { names }), { min: 1 }), exclude: exactly(true), match: modes, matchOut: modes,
});
const setting = object({ id, name, kind: word(SETTING_KINDS) }, { names, options: list(option, { min: 1 }), default: json, min: number(), max: number() });

const schema = object({
  spec: text({ fits: /^\d+\.\d+$/, says: 'is major.minor, as "1.0"' }),
  id: text({ fits: ID, says: `fits ${ID}` }),
  name,
  home: address,
  kind: word(['works', 'series', 'both']),
  adult: flag,
  languages: list(lang, { min: 1 }),
  hosts: list(either(hostPattern, hostRule), { min: 1 }),
  pace,
  lists: list(either(id, named()), { min: 1 }),
  refs: object({ item: refRule }, { chapter: refRule }),
  gives: list(text()),
}, {
  names, icon: either(address, text({ fits: MARK, max: 8000, says: 'is an https address, or an SVG mark of the package\'s own' })), family: text({ fits: ID }), site: record(json),
  signs: list(sign), shares: id, buckets,
  rates: object({}, { ahead: number({ whole: true, min: 0, max: 20 }), pages: number({ whole: true, min: 1, max: 16 }), jobs: number({ whole: true, min: 1, max: 8 }) }),
  pages: list(sitePage, { min: 1 }),
  search: object({}, { tags: list(word(TAG_KINDS), { min: 1 }), people: list(word(ROLES), { min: 1 }), languages: list(lang, { min: 1 }), sorts: list(either(id, named()), { min: 1 }) }),
  filters: list(filter, { min: 1 }), layout: list(list(id, { min: 1, max: 2 }), { min: 1 }),
  details: word(['inline', 'apart', 'each']),
  defaults: object({}, { category: modelWord, rating: modelWord, language: lang, original: lang, direction: word(DIRECTIONS), title: lang }),
  words: object({}, { category: declared, rating: declared }),
  auth: object({ kind: word(['window', 'cookies', 'key']), unlocks: list(word(UNLOCKS), { min: 1 }) }, {
    page: address, cookies: list(text(), { min: 1 }), asks: list(text({ fits: COOKIE, says: 'is a cookie\'s name' }), { min: 1 }),
    holds: list(text({ fits: COOKIE, says: 'is a cookie\'s name' }), { min: 1 }),
    key: object({ setting: id, on: list(hostPattern, { min: 1 }) }, { header, param: text(), format: text({ fits: /\{key\}/, says: 'holds {key}' }) }),
    pace, buckets,
  }),
  settings: list(setting, { min: 1 }),
  continuity: object({}, { pageKey: template, moves: flag }),
  na: record(object({ reason: text(), evidence: text() }), /^[SLH]\d+\.\d+$/),
});

/** The model's fields a manifest's `gives` may name. `ref` and `title` are always there, and `extra` is the source's own. */
export const GIVES = [
  'altTitles', 'description', 'cover', 'people', 'tags', 'category', 'rating', 'status', 'years', 'posted', 'updated',
  'language', 'languages', 'original', 'counts.pages', 'counts.chapters', 'counts.volumes', 'direction', 'schedule', 'links', 'related',
  'uploader', 'chapters', 'pageHints', 'thumbs', 'stats.score', 'stats.votes', 'stats.favourites', 'stats.views', 'stats.rank',
  'chapter.kind', 'chapter.number', 'chapter.volume', 'chapter.title', 'chapter.posted', 'chapter.groups', 'chapter.language',
  'chapter.pages', 'chapter.lock', 'chapter.thumbnail', 'chapter.thumbs',
] as const;

const POINT: [RegExp, string][] = [
  [/^id$/, 'S1.6'], [/^defaults/, 'S1.7'], [/^words/, 'S1.16'], [/^na/, 'S1.9'], [/^(hosts|home|icon)/, 'S1.11'], [/^signs/, 'S4.7'],
  [/^auth\.pace/, 'S8.1'], [/^auth\.buckets/, 'S8.3'], [/^auth/, 'S7.1'], [/^settings/, 'S7.5'], [/^pace/, 'S8.1'], [/^buckets/, 'S8.3'],
];
const pointOf = (at: string) => POINT.find(([re]) => re.test(at))?.[1] ?? 'S1.1';

/** What the release job adds to a manifest it publishes (package.md). */
const added = object({
  version: (value, at, out) => { if (!versionIn(value)) out.push({ at, says: 'is a version: 1, 1.1, 1.2, …' }); }, calls: list(word(CALLS)), needs: list(text({ max: 40 })),
  sourceHash: text({ fits: /^[0-9a-f]{64}$/, says: 'is a SHA-256, in hex' }),
});

/**
 * Everything wrong with a published manifest: what the release job added to it, and the faults of the manifest its
 * author wrote. Every host reads a package's manifest with this.
 */
export function publishedFaults(value: unknown): ManifestFault[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return manifestFaults(value);
  const { version, calls, needs, sourceHash, ...authored } = value as Record<string, unknown>;
  return [...faults(added, { version, calls, needs, sourceHash }).map((f) => ({ ...f, point: pointOf(f.at) })), ...manifestFaults(authored)];
}

/** Everything wrong with a manifest, each fault with the point it breaks. None: it fits the schema. */
export function manifestFaults(value: unknown): ManifestFault[] {
  const found = faults(schema, value);
  const out = (at: string, says: string) => found.push({ at, says });
  if (found.length) return found.map((f) => ({ ...f, point: pointOf(f.at) }));
  const m = value as Manifest;

  const [major, minor] = m.spec.split('.').map(Number), [ours, oursMinor] = SPEC.split('.').map(Number);
  if (major !== ours || minor! > oursMinor!) out('spec', `this library reads ${SPEC}`);
  // (Said, so that a host older than the word offers its update.)
  if (m.details === 'each' && minor! < 1) out('spec', 'is 1.1 or later with `details: "each"`');
  const laidOut = m.layout || m.filters?.some((f) => NEWER_KINDS.includes(f.kind) || f.look || f.columns || f.options?.some((o) => typeof o === 'object' && o.hint));
  if (laidOut && minor! < 2) out('spec', 'is 1.2 or later with a layout, or a filter of a kind or a look that came with it');

  const hosts = declaredHosts(m.hosts);
  const onHost = (at: string, value?: string) => { if (value && !hosts.fits(new URL(value))) out(at, 'is on a host the manifest declares'); };
  onHost('home', m.home); if (!m.icon?.startsWith('data:')) onHost('icon', m.icon); onHost('auth.page', m.auth?.page);
  m.pages?.forEach((page, i) => onHost(`pages[${i}].url`, page.url));
  const passes = m.pages?.some((page) => page.earns === 'session');
  m.signs?.forEach((sign, i) => {
    if (sign.page !== '{url}') onHost(`signs[${i}].page`, sign.page);
    if (sign.page && sign.is !== 'check') out(`signs[${i}].page`, 'is for a sign of the kind "check"');
    if (sign.is === 'check' && !sign.page && !passes) out(`signs[${i}].page`, 'is needed: the page a person passes the check on, where no site page earns the pass');
  });

  const paceFaults = (p: Pace, at: string) => {
    const numbers = p.interval !== undefined || p.jitter !== undefined || p.images !== undefined || p.concurrency !== undefined;
    if (p.basis.from === 'default' && numbers) out(at, 'gives no numbers with the basis "default": the library has its own');
    if (p.basis.from !== 'default' && !numbers) out(at, 'gives its numbers, since its basis says where they come from');
  };
  // Requests named as a bucket names them: a host pattern and a path's start, and a path's pattern of its own.
  const scopeFaults = (scope: Scope, at: string) => {
    if (patternFault(scope.match.split('/')[0])) out(`${at}.match`, 'starts with a host pattern');
    if (scope.path && (!scope.path.startsWith('/') || holes(scope.path).some((h) => h.name === 'home' || h.name.startsWith('extra.')))) out(`${at}.path`, 'is a path\'s pattern, from its first /, with holes of its own');
  };
  const bucketFaults = (list: Bucket[] | undefined, at: string) => list?.forEach((bucket, i) => {
    if ((bucket.interval === undefined) === (bucket.perMinute === undefined)) out(`${at}[${i}]`, 'has an interval or a number a minute, one of the two');
    scopeFaults(bucket, `${at}[${i}]`);
    if (bucket.basis.from === 'default') out(`${at}[${i}].basis`, 'says where the limit comes from');
  });
  paceFaults(m.pace, 'pace');
  bucketFaults(m.buckets, 'buckets');

  const listIds = m.lists.map((l) => (typeof l === 'string' ? l : l.id));
  if (new Set(listIds).size !== listIds.length) out('lists', 'names no list twice');
  m.filters?.forEach((f, i) => {
    if ((f.kind === 'one' || f.kind === 'many') !== !!f.options) out(`filters[${i}].options`, 'are for the kinds "one" and "many", and needed there');
    if (!f.name) out(`filters[${i}].name`, 'is needed');
    for (const on of f.on ?? []) if (on !== 'search' && !listIds.includes(on)) out(`filters[${i}].on`, `"${on}" is "search" or one of the lists`);
    if (f.default !== undefined && !NEWER_KINDS.includes(f.kind)) choiceFault(f.kind, f.options, f.default, `filters[${i}].default`, out);
    filterFaults(f, `filters[${i}]`, out);
  });
  if (new Set(m.filters?.map((f) => f.id)).size !== (m.filters?.length ?? 0)) out('filters', 'names no filter twice');
  if (m.layout) {
    const placed = m.layout.flat(), ids = (m.filters ?? []).map((f) => f.id);
    if (placed.length !== ids.length || new Set(placed).size !== placed.length || ids.some((id) => !placed.includes(id))) out('layout', 'has every filter once, by its id');
  }
  if ((m.filters?.some((f) => !f.on || f.on.includes('search')) || m.search?.sorts) && !m.search) out('search', 'is declared where a filter or an order is the search\'s');

  const settingIds = new Map((m.settings ?? []).map((s) => [s.id, s]));
  m.settings?.forEach((s, i) => {
    if ((s.kind === 'one' || s.kind === 'many') !== !!s.options) out(`settings[${i}].options`, 'are for the kinds "one" and "many", and needed there');
    if (s.kind === 'number' && s.default === undefined) out(`settings[${i}].default`, 'is needed for a number');
    if (s.kind === 'secret' && s.default !== undefined) out(`settings[${i}].default`, 'a secret has none');
    if (s.default !== undefined && s.kind !== 'secret') choiceFault(s.kind, s.options, s.default, `settings[${i}].default`, out, s);
  });

  const a = m.auth;
  if (a) {
    const wants = { window: ['page', 'cookies'], cookies: ['cookies', 'asks'], key: ['key'] }[a.kind];
    for (const field of ['page', 'cookies', 'asks', 'key'] as const) {
      // (Where a sign-in by its cookies may name the page the person signs in on.)
      if (field === 'page' && a.kind === 'cookies') continue;
      if (wants.includes(field) !== (a[field] !== undefined)) out(`auth.${field}`, wants.includes(field) ? `is needed with the kind "${a.kind}"` : `is not for the kind "${a.kind}"`);
    }
    // (The cookies that carry a window's sign-in may be named; a window's alone.)
    if (a.holds && a.kind !== 'window') out('auth.holds', `is not for the kind "${a.kind}"`);
    if (a.key) {
      if (settingIds.get(a.key.setting)?.kind !== 'secret') out('auth.key.setting', 'names a setting of the kind "secret"');
      if ((a.key.header === undefined) === (a.key.param === undefined)) out('auth.key', 'is sent as a header or as a parameter, one of the two');
    }
    // Higher limits are what signing in gives the library: the pace and the buckets it keeps to then.
    const limits = a.unlocks.includes('limits');
    if (limits && !a.pace && !a.buckets) out('auth.unlocks', 'unlocks limits only with the pace or the buckets kept to while signed in (auth.pace, auth.buckets)');
    if (!limits && (a.pace || a.buckets)) out('auth', 'has a pace or buckets of its own only where it unlocks limits');
    if (a.pace) paceFaults(a.pace, 'auth.pace');
    bucketFaults(a.buckets, 'auth.buckets');
  }

  m.pages?.forEach((page, i) => {
    if (!!page.run !== !!page.routes) out(`pages[${i}]`, 'has a function to run and the routes it serves, both or neither');
    if (!page.run && !page.earns) out(`pages[${i}]`, 'says what it is for: it runs a function, or it earns something');
    if (typeof page.earns === 'object') {
      if (!page.routes?.includes(page.earns.from)) out(`pages[${i}].earns.from`, 'is one of the page\'s routes');
      if ((page.earns.header === undefined) === (page.earns.param === undefined)) out(`pages[${i}].earns`, 'is sent as a header or as a parameter, one of the two');
      page.earns.on.forEach((scope, j) => {
        if (typeof scope !== 'string') scopeFaults(scope, `pages[${i}].earns.on[${j}]`);
        else if (patternFault(scope.split('/')[0])) out(`pages[${i}].earns.on[${j}]`, 'is a host pattern, or one with a path\'s start');
      });
    }
  });
  if (new Set(m.pages?.map((page) => page.name)).size !== (m.pages?.length ?? 0)) out('pages', 'names no page twice');

  for (const [which, rule] of Object.entries(m.refs)) {
    const parts = new Set(['ref', 'home', ...(rule.shape ? holes(rule.shape).map((h) => h.name) : [])]);
    if (rule.shape && holes(rule.shape).some((h) => h.name === 'ref' || h.name === 'home' || h.take)) out(`refs.${which}.shape`, 'names the ref\'s own parts, each whole');
    for (const field of ['of', 'short'] as const) {
      if (rule[field] && holes(rule[field]!).some((h) => !parts.has(h.name))) out(`refs.${which}.${field}`, 'is made of the ref and its parts');
    }
    if (which === 'item' && rule.of) out('refs.item.of', 'is a chapter\'s');
    if (rule.reads && !rule.shape && !rule.reads.every((t) => holes(t).some((h) => h.name === 'ref'))) out(`refs.${which}.reads`, 'each names {ref}, or every part of the shape');
    if (rule.reads && rule.shape && !rule.reads.every((t) => holes(rule.shape!).every((part) => holes(t).some((h) => h.name === part.name)))) out(`refs.${which}.reads`, 'each names every part of the shape');
  }
  if (m.refs.chapter?.reads && !m.refs.chapter.of) out('refs.chapter.of', 'is needed for a chapter\'s address to open its series');
  if (m.continuity?.pageKey && !/\/\{n\}\.\{ext\}$/.test(m.continuity.pageKey)) out('continuity.pageKey', 'ends /{n}.{ext}');
  // A value the gallery keeps is a stored page's key's alone: every other template is filled before anything is kept.
  const keptHole = (at: string, template?: string) => { if (template && holes(template).some((h) => h.name.startsWith('extra.'))) out(at, 'names {extra.…} only in continuity.pageKey'); };
  for (const [which, rule] of Object.entries(m.refs)) {
    for (const field of ['shape', 'of', 'link', 'short'] as const) keptHole(`refs.${which}.${field}`, rule[field]);
    rule.reads?.forEach((t, i) => keptHole(`refs.${which}.reads[${i}]`, t));
  }
  m.signs?.forEach((sign, i) => keptHole(`signs[${i}].redirect`, sign.redirect));

  const known = wordsOf(m);
  for (const list of ['category', 'rating'] as const) {
    const base: readonly string[] = list === 'category' ? CATEGORIES : RATINGS;
    const ids = (m.words?.[list] ?? []).map((w) => w.id);
    ids.forEach((id, i) => {
      if (base.includes(id)) out(`words.${list}[${i}].id`, `"${id}" is a word the app has already`);
      else if (ids.indexOf(id) !== i) out(`words.${list}[${i}].id`, 'is declared once');
    });
    const value = m.defaults?.[list];
    if (value !== undefined && !known[list].includes(value)) out(`defaults.${list}`, `"${value}" is a word of the model, or one \`words\` declares`);
  }

  const gives = new Set<string>(GIVES);
  m.gives.forEach((field, i) => { if (!gives.has(field)) out(`gives[${i}]`, `"${field}" is a field of the model`); });
  if (new Set(m.gives).size !== m.gives.length) out('gives', 'names no field twice');
  if (!!m.family !== !!m.site && m.site) out('site', 'is for a site of a family');

  return found.map((f) => ({ ...f, point: pointOf(f.at) }));
}

/** What a filter's kind takes, and no other: each field that isn't its own, and each it needs. */
const FIELDS: Partial<Record<keyof Filter, readonly string[]>> = {
  look: ['one', 'many'], columns: ['many', 'tags'], of: ['number', 'range'], min: ['number', 'range'], max: ['number', 'range'],
  groups: ['tags'], exclude: ['tags'], match: ['tags'], matchOut: ['tags'],
};
function filterFaults(f: Filter, at: string, out: (at: string, says: string) => void) {
  for (const [field, kinds] of Object.entries(FIELDS)) if (f[field as keyof Filter] !== undefined && !kinds.includes(f.kind)) out(`${at}.${field}`, `is for the kinds ${kinds.map((k) => `"${k}"`).join(' and ')}`);
  if (NEWER_KINDS.includes(f.kind) && f.default !== undefined) out(`${at}.default`, `is for the kinds that start on something: nothing is chosen of a "${f.kind}" until the person does`);
  if (f.look === 'segments' && f.kind !== 'one') out(`${at}.look`, '"segments" is for the kind "one"');
  if (f.look && f.columns) out(`${at}.columns`, 'is for options to tick');
  if (f.of === 'date' && f.kind === 'number') out(`${at}.of`, 'is "number" or "year": one day is the kind "date"');
  if (f.kind === 'range' && !f.of) out(`${at}.of`, 'is needed');
  if (f.of === 'date' && (f.min !== undefined || f.max !== undefined)) out(at, 'has no min or max of days');
  if (f.kind !== 'tags') return;
  if (!f.groups) { out(`${at}.groups`, 'is needed'); return; }
  const ids = f.groups.flatMap((g) => g.options).map((o) => (typeof o === 'string' ? o : o.id));
  if (new Set(ids).size !== ids.length) out(`${at}.groups`, 'have no option twice: a value is an option\'s id alone');
  if (new Set(f.groups.map((g) => g.id)).size !== f.groups.length) out(`${at}.groups`, 'names no group twice');
  if (f.matchOut && !f.exclude) out(`${at}.matchOut`, 'is for a filter that leaves out (`exclude`)');
  for (const field of ['match', 'matchOut'] as const) if (f[field] && new Set(f[field]).size !== f[field].length) out(`${at}.${field}`, 'names no way twice');
}

function choiceFault(kind: string, options: (string | { id: string })[] | undefined, value: Json, 
  at: string, out: (at: string, says: string) => void, range?: { min?: number; max?: number }) {
  const ids = (options ?? []).map((o) => (typeof o === 'string' ? o : o.id));
  const ok = kind === 'toggle' ? typeof value === 'boolean'
    : kind === 'text' ? typeof value === 'string'
    : kind === 'one' ? typeof value === 'string' && ids.includes(value)
    : kind === 'many' ? Array.isArray(value) && value.every((v) => typeof v === 'string' && ids.includes(v))
    : kind === 'number' ? typeof value === 'number' && value >= (range?.min ?? -Infinity) && value <= (range?.max ?? Infinity)
    : false;
  if (!ok) out(at, `fits the kind "${kind}"`);
}

/** Whether `value` is one setting `s` can stand at. */
export function fitsKind(s: Setting, value: Json): boolean {
  let fits = true;
  choiceFault(s.kind, s.options, value, '', () => { fits = false; }, s);
  return fits;
}

/** A site of a family: the family's fields, each replaced whole by the site's own, bar `site`, joined key by key. */
export function withFamily(site: Record<string, Json>, family: Record<string, Json>): Record<string, Json> {
  const joined = { ...(family.site as Record<string, Json> | undefined), ...(site.site as Record<string, Json> | undefined) };
  return { ...family, ...site, ...(Object.keys(joined).length ? { site: joined } : {}) };
}

/** Each list's words for one source: the ones the app ships, then the ones the source declares, in its order. */
export function wordsOf(manifest: Pick<Manifest, 'words'>): Record<keyof Words, string[]> {
  return {
    category: [...CATEGORIES, ...(manifest.words?.category ?? []).map((w) => w.id)],
    rating: [...RATINGS, ...(manifest.words?.rating ?? []).map((w) => w.id)],
  };
}

/** What a manifest asks of a host beyond requests. */
export function needsOf(manifest: Pick<Manifest, 'pages'>): Need[] {
  const pages = manifest.pages ?? [];
  return [...(pages.length ? ['page' as const] : []), ...(pages.some((page) => page.check) ? ['check' as const] : [])];
}

/** The library's own numbers, for a source that declares none (traffic.md). */
export const DEFAULT_PACE = { interval: 1000, jitter: 0, images: 3, concurrency: 1 } as const;
export const DEFAULT_RATES = { ahead: 2, pages: 3, jobs: 2 } as const;
export type FullPace = Required<Omit<Pace, 'basis'>>;
export const paceOf = (pace: Pace): FullPace => ({
  interval: pace.interval ?? DEFAULT_PACE.interval, jitter: pace.jitter ?? DEFAULT_PACE.jitter,
  images: pace.images ?? DEFAULT_PACE.images, concurrency: pace.concurrency ?? DEFAULT_PACE.concurrency,
});
export const ratesOf = (rates?: Rates): Required<Rates> => ({ ...DEFAULT_RATES, ...rates });
/** What signing in changes of the library's spending, where the source unlocks limits: its pace and its buckets, each in place of the source's own. */
export interface SignedIn { pace?: FullPace; buckets?: Bucket[] }
export const signedInOf = (auth?: Pick<Auth, 'pace' | 'buckets'>): SignedIn | undefined => (auth?.pace || auth?.buckets
  ? { ...(auth.pace ? { pace: paceOf(auth.pace) } : {}), ...(auth.buckets ? { buckets: auth.buckets } : {}) } : undefined);
/**
 * A bucket's interval, whichever way it was declared. The number a minute a site publishes is spent with a fifth to spare: a
 * site counts arrivals, and requests sent right at its limit arrive closer than they left.
 */
export const bucketInterval = (bucket: Bucket): number => bucket.interval ?? Math.ceil((bucket.basis.from === 'published' ? 75000 : 60000) / bucket.perMinute!);

/** The headers a source may set, and so the only ones the gate takes from it. */
export const mayset = (name: string): boolean => (SOURCE_HEADERS as readonly string[]).includes(name.toLowerCase());
