// model.ts — every answer of a source, read against the model before anything takes it (L3).
//
// Reading forgives what a later version of the model may add: a field it doesn't know is dropped, and a word
// it doesn't know, in a list that can grow, reads as the list's general one. What doesn't fit at all fails
// the call as 'changed'. Each thing found is kept with the spec point it touches: a host acts only on what
// doesn't fit, and the tester reports the rest too (an empty value, markup in a text, a word outside its list).
import { SourceError } from './errors.ts';
import { httpsAddress, type DeclaredHosts } from './hosts.ts';
import {
  DIRECTIONS, LOCK_KINDS, RELATIONS, ROLES, STATUSES, TAG_KINDS, WEEKDAYS,
  type Card, type Chapter, type Derived, type Item, type Json, type Match, type Moved, type Page, type Part, type Picture, type Read, type Thumb,
} from './types.ts';

export interface Finding {
  at: string;
  says: string;
  /** The point it touches: S2.1 a shape, S2.2 an empty value, S2.3 markup, S2.4 a word, L3.4 a size, L3.5 an address. */
  point: string;
  /** The answer doesn't fit: the call fails. Otherwise the value was dropped or read as its list's general word. */
  fatal: boolean;
}
export interface Reading<T> { value: T | null; findings: Finding[] }
export interface ReadContext {
  hosts: DeclaredHosts;
  /** Whether the source has `cover()` and `page()`: a picture is then a value for that call, and else an address. */
  calls: { cover: boolean; page: boolean };
  /** The categories and the ratings this source's answers may carry: the app's own, and the ones it declares (manifest.ts `wordsOf`). */
  words: { category: readonly string[]; rating: readonly string[] };
}

export const CAPS = { text: 2000, description: 20000, list: 20000, extra: 128 * 1024, ref: 128 } as const;
const LANG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
// A tag is one of HTML's own. A site's literal "<Name>" in a title or a description is text, and stays.
const TAGS = 'a|abbr|b|bdi|bdo|big|blockquote|br|button|center|cite|code|dd|del|details|div|dl|dt|em|figure|font|form|h[1-6]|hr|i|iframe|img|input|ins|kbd|label|li|mark|ol|p|pre|q|rp|rt|ruby|s|script|small|source|span|strike|strong|style|sub|summary|sup|svg|table|tbody|td|th|thead|tr|tt|u|ul|video|wbr';
const MARKUP = new RegExp(`</?(?:${TAGS})(?:\\s[^<>]*)?/?>|&(?:[a-zA-Z][a-zA-Z0-9]{1,30}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});`, 'i');
const NOTHING = /^(?:unknown|n\/a|none|null|undefined|-+|\?+)$/i;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

class Reader {
  readonly findings: Finding[] = [];
  readonly ctx: ReadContext;
  constructor(ctx: ReadContext) { this.ctx = ctx; }
  bad(at: string, says: string, point = 'S2.1'): undefined { this.findings.push({ at, says, point, fatal: true }); return undefined; }
  note(at: string, says: string, point: string): undefined { this.findings.push({ at, says, point, fatal: false }); return undefined; }

  /** An object's known fields; a field it doesn't know is dropped (L3.2). */
  fields(value: unknown, at: string, known: readonly string[]): Record<string, unknown> | undefined {
    if (!isObject(value)) return this.bad(at, 'is an object');
    for (const name of Object.keys(value)) if (!known.includes(name)) this.note(`${at}.${name}`, 'is not a field of the model', 'S2.1');
    return value;
  }
  text(value: unknown, at: string, max: number = CAPS.text): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') return this.bad(at, 'is text');
    if (!value.trim() || NOTHING.test(value.trim())) return this.note(at, 'is left out where the site gives nothing', 'S2.2');
    if (value.length > max) return this.bad(at, `is at most ${max} characters`, 'L3.4');
    if (MARKUP.test(value)) this.note(at, 'holds markup or a character entity', 'S2.3');
    return value;
  }
  /** One text, or the same text by language. */
  byLanguage(value: unknown, at: string, max?: number): string | Record<string, string> | undefined {
    if (!isObject(value)) return this.text(value, at, max);
    const out: Record<string, string> = {};
    for (const [code, inner] of Object.entries(value)) {
      const text = this.lang(code, `${at}.${code}`) && this.text(inner, `${at}.${code}`, max);
      if (text) out[code] = text;
    }
    return Object.keys(out).length ? out : this.note(at, 'is left out where the site gives nothing', 'S2.2');
  }
  lang(value: unknown, at: string): string | undefined {
    if (value === undefined) return undefined;
    return typeof value === 'string' && LANG.test(value) ? value : this.bad(at, 'is a language code', 'S2.4');
  }
  seconds(value: unknown, at: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1e11) return this.bad(at, 'is a time in seconds', 'S2.4');
    return value === 0 ? this.note(at, 'is left out where the site gives no time', 'S2.2') : value;
  }
  count(value: unknown, at: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return this.bad(at, 'is a whole number');
    return value === 0 ? this.note(at, 'is left out where the site gives no count', 'S2.2') : value;
  }
  number(value: unknown, at: string): number | undefined {
    if (value === undefined) return undefined;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : this.bad(at, 'is a number');
  }
  flag(value: unknown, at: string): boolean | undefined {
    if (value === undefined) return undefined;
    return typeof value === 'boolean' ? value : this.bad(at, 'is true or false');
  }
  /** A word of a list. One the list doesn't know reads as `general` where the list can grow, and else doesn't fit. */
  word<W extends string>(value: unknown, at: string, words: readonly W[], grows?: { general: W | undefined }): W | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') return this.bad(at, 'is a word', 'S2.4');
    if ((words as readonly string[]).includes(value)) return value as W;
    if (!grows) return this.bad(at, `is one of: ${words.join(', ')}`, 'S2.4');
    this.note(at, `"${value}" is not one of: ${words.join(', ')}`, 'S2.4');
    return grows.general;
  }
  list<T>(value: unknown, at: string, each: (entry: unknown, at: string) => T | undefined, o: { empty?: boolean } = {}): T[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) return this.bad(at, 'is a list');
    if (value.length > CAPS.list) return this.bad(at, `has at most ${CAPS.list} entries`, 'L3.4');
    const out = value.map((entry, i) => each(entry, `${at}[${i}]`)).filter((entry): entry is T => entry !== undefined);
    if (!value.length && !o.empty) return this.note(at, 'is left out where the site gives none', 'S2.2');
    return out.length || o.empty ? out : undefined;
  }
  json(value: unknown, at: string, max: number = CAPS.extra): Json | undefined {
    if (value === undefined) return undefined;
    let text: string | undefined;
    try { text = JSON.stringify(value); } catch { /* not JSON */ }
    if (text === undefined || !sameJson(JSON.parse(text), value)) return this.bad(at, 'is JSON');
    if (new TextEncoder().encode(text).length > max) return this.bad(at, `is at most ${max / 1024} KB as JSON`, 'L3.4');
    return value as Json;
  }
  address(value: unknown, at: string): string | undefined {
    if (value === undefined) return undefined;
    return httpsAddress(value) ? value as string : this.bad(at, 'is an https address', 'L3.5');
  }
  /** A picture: a value for the source's own call where it has one, and else an address on a declared host. */
  picture(value: unknown, at: string, call: 'cover' | 'page'): Picture | undefined {
    if (value === undefined) return undefined;
    if (this.ctx.calls[call]) return value === null ? this.bad(at, 'is a value for the source\'s own call') : this.json(value, at, CAPS.text * 4);
    const url = httpsAddress(value);
    if (!url) return this.bad(at, 'is an https address', 'L3.5');
    return this.ctx.hosts.fits(url) ? value as string : this.bad(at, `is on ${url.host}, a host the manifest doesn't declare`, 'L3.5');
  }
  ref(value: unknown, at: string): string | undefined {
    if (typeof value !== 'string' || !value) return this.bad(at, 'is a ref');
    return value.length > CAPS.ref ? this.bad(at, `is at most ${CAPS.ref} characters`, 'L3.4') : value;
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((entry, i) => sameJson(entry, b[i]));
  if (isObject(a) && isObject(b) && Object.getPrototypeOf(b) === Object.prototype) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => sameJson(a[key], b[key]));
  }
  return false;
}
/** An object of the fields that have a value, in the order written. */
const kept = <T extends object>(fields: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

const ITEM = ['ref', 'title', 'altTitles', 'description', 'cover', 'people', 'tags', 'category', 'rating', 'status', 'years',
  'posted', 'updated', 'language', 'original', 'languages', 'counts', 'direction', 'schedule', 'links', 'related', 'uploader', 'chapters',
  'pageHints', 'thumbs', 'stats', 'extra'] as const;
const CHAPTER = ['ref', 'kind', 'number', 'volume', 'title', 'posted', 'groups', 'language', 'pages', 'lock', 'thumbnail', 'thumbs', 'extra'] as const;

function chapter(r: Reader, value: unknown, at: string): Chapter | undefined {
  const v = r.fields(value, at, CHAPTER);
  if (!v) return undefined;
  const ref = r.ref(v.ref, `${at}.ref`);
  const lock = v.lock === undefined ? undefined : r.fields(v.lock, `${at}.lock`, ['kind', 'freeAt']);
  if (lock && lock.kind === undefined) r.bad(`${at}.lock.kind`, 'is needed');
  return ref === undefined ? undefined : kept<Chapter>({
    ref,
    kind: r.word(v.kind, `${at}.kind`, ['volume']),
    number: r.number(v.number, `${at}.number`),
    volume: r.number(v.volume, `${at}.volume`),
    title: r.text(v.title, `${at}.title`),
    posted: r.seconds(v.posted, `${at}.posted`),
    groups: r.list(v.groups, `${at}.groups`, (e, a) => r.text(e, a)),
    language: r.lang(v.language, `${at}.language`),
    pages: r.count(v.pages, `${at}.pages`),
    lock: lock && kept<NonNullable<Chapter['lock']>>({
      kind: r.word(lock.kind, `${at}.lock.kind`, LOCK_KINDS, { general: undefined }),
      freeAt: r.seconds(lock.freeAt, `${at}.lock.freeAt`),
    }),
    thumbnail: r.picture(v.thumbnail, `${at}.thumbnail`, 'cover'),
    thumbs: r.flag(v.thumbs, `${at}.thumbs`),
    extra: r.json(v.extra, `${at}.extra`),
  });
}

// `partial`: derive's answer, where a field the kept record lacks is left out, `ref` and `title` among them.
function item(r: Reader, value: unknown, at: string, partial = false): Item | undefined {
  const v = r.fields(value, at, ITEM);
  if (!v) return undefined;
  const ref = partial && v.ref === undefined ? undefined : r.ref(v.ref, `${at}.ref`);
  const title = v.title === undefined ? (partial ? undefined : r.bad(`${at}.title`, 'is needed')) : r.byLanguage(v.title, `${at}.title`);
  if (v.title !== undefined && title === undefined && !r.findings.some((f) => f.fatal && f.at.startsWith(`${at}.title`))) r.bad(`${at}.title`, 'is needed');
  const sub = <T extends object>(name: string, known: readonly string[], read: (o: Record<string, unknown>, a: string) => { [K in keyof T]: T[K] | undefined }): T | undefined => {
    if (v[name] === undefined) return undefined;
    const o = r.fields(v[name], `${at}.${name}`, known);
    const out = o && kept<T>(read(o, `${at}.${name}`));
    return out && Object.keys(out).length ? out : o && r.note(`${at}.${name}`, 'is left out where the site gives nothing', 'S2.2');
  };
  const each = <T extends object>(known: readonly string[], read: (o: Record<string, unknown>, a: string) => { [K in keyof T]: T[K] | undefined }, needs: (keyof T)[]) =>
    (entry: unknown, a: string): T | undefined => {
      const o = r.fields(entry, a, known);
      const out = o && kept<T>(read(o, a));
      if (!out) return undefined;
      for (const name of needs) if (out[name] === undefined) return r.findings.some((f) => f.at === `${a}.${String(name)}`) ? undefined : r.bad(`${a}.${String(name)}`, 'is needed');
      return out;
    };
  if (!partial && (ref === undefined || title === undefined)) return undefined;
  return kept<Item>({
    ref, title,
    altTitles: r.list(v.altTitles, `${at}.altTitles`, each<{ lang?: string; text: string }>(['lang', 'text'], (o, a) => ({ lang: r.lang(o.lang, `${a}.lang`), text: r.text(o.text, `${a}.text`) }), ['text'])),
    description: r.byLanguage(v.description, `${at}.description`, CAPS.description),
    cover: r.picture(v.cover, `${at}.cover`, 'cover'),
    people: r.list(v.people, `${at}.people`, each<NonNullable<Item['people']>[number]>(['name', 'roles'], (o, a) => ({
      name: r.text(o.name, `${a}.name`),
      roles: r.list(o.roles, `${a}.roles`, (e, b) => r.word(e, b, ROLES, { general: undefined })),
    }), ['name'])),
    tags: r.list(v.tags, `${at}.tags`, each<NonNullable<Item['tags']>[number]>(['kind', 'name'], (o, a) => ({
      kind: r.word(o.kind, `${a}.kind`, TAG_KINDS, { general: 'other' }), name: r.text(o.name, `${a}.name`),
    }), ['kind', 'name'])),
    category: r.word(v.category, `${at}.category`, r.ctx.words.category, { general: 'misc' }),
    rating: r.word(v.rating, `${at}.rating`, r.ctx.words.rating),
    status: r.word(v.status, `${at}.status`, STATUSES, { general: undefined }),
    years: sub<NonNullable<Item['years']>>('years', ['start', 'end'], (o, a) => ({ start: r.count(o.start, `${a}.start`), end: r.count(o.end, `${a}.end`) })),
    posted: r.seconds(v.posted, `${at}.posted`),
    updated: r.seconds(v.updated, `${at}.updated`),
    language: r.lang(v.language, `${at}.language`),
    original: r.lang(v.original, `${at}.original`),
    languages: r.list(v.languages, `${at}.languages`, (e, a) => r.lang(e, a)),
    counts: sub<NonNullable<Item['counts']>>('counts', ['pages', 'chapters', 'volumes'], (o, a) => ({
      pages: r.count(o.pages, `${a}.pages`), chapters: r.count(o.chapters, `${a}.chapters`), volumes: r.count(o.volumes, `${a}.volumes`),
    })),
    direction: r.word(v.direction, `${at}.direction`, DIRECTIONS),
    schedule: r.list(v.schedule, `${at}.schedule`, (e, a) => r.word(e, a, WEEKDAYS)),
    links: r.list(v.links, `${at}.links`, each<NonNullable<Item['links']>[number]>(['site', 'id', 'url'], (o, a) => ({
      site: r.text(o.site, `${a}.site`), id: r.text(o.id, `${a}.id`), url: r.address(o.url, `${a}.url`),
    }), ['site', 'url'])),
    related: r.list(v.related, `${at}.related`, each<NonNullable<Item['related']>[number]>(['ref', 'relation', 'title', 'language'], (o, a) => ({
      ref: r.ref(o.ref, `${a}.ref`), relation: r.word(o.relation, `${a}.relation`, RELATIONS, { general: 'other' }), title: r.text(o.title, `${a}.title`),
      language: r.lang(o.language, `${a}.language`),
    }), ['ref', 'relation'])),
    uploader: r.text(v.uploader, `${at}.uploader`),
    chapters: r.list(v.chapters, `${at}.chapters`, (e, a) => chapter(r, e, a)),
    pageHints: r.list(v.pageHints, `${at}.pageHints`, each<{ width: number; height: number }>(['width', 'height'], (o, a) => ({
      width: r.count(o.width, `${a}.width`), height: r.count(o.height, `${a}.height`),
    }), ['width', 'height'])),
    thumbs: r.flag(v.thumbs, `${at}.thumbs`),
    stats: sub<NonNullable<Item['stats']>>('stats', ['score', 'votes', 'favourites', 'views', 'rank'], (o, a) => ({
      score: r.number(o.score, `${a}.score`), votes: r.number(o.votes, `${a}.votes`), favourites: r.number(o.favourites, `${a}.favourites`),
      views: r.number(o.views, `${a}.views`), rank: r.number(o.rank, `${a}.rank`),
    })),
    extra: r.json(v.extra, `${at}.extra`),
  });
}

/** For an answer that holds no picture and no word of a list. */
const PLAIN: ReadContext = { hosts: { ruleFor: () => null, fits: () => false, patterns: [] }, calls: { cover: false, page: false }, words: { category: [], rating: [] } };
const done = <T>(r: Reader, value: T | undefined): Reading<T> => ({ value: value === undefined || r.findings.some((f) => f.fatal) ? null : value, findings: r.findings });

export function readItem(value: unknown, ctx: ReadContext, at = 'item'): Reading<Item> {
  const r = new Reader(ctx);
  return done(r, item(r, value, at));
}
/** `derive`'s answer: an item as far as the kept record holds it (Derived), or null for nothing to read. */
export function readDerived(value: unknown, ctx: ReadContext): Reading<Derived | { none: true }> {
  const r = new Reader(ctx);
  if (value === null) return done(r, { none: true as const });
  return done(r, item(r, value, 'derive', true) as Derived | undefined);
}
function part<T>(r: Reader, value: unknown, at: string, each: (entry: unknown, at: string) => T | undefined): Part<T> | undefined {
  const v = r.fields(value, at, ['items', 'next']);
  if (!v) return undefined;
  const items = v.items === undefined ? r.bad(`${at}.items`, 'is needed') : r.list(v.items, `${at}.items`, each, { empty: true });
  const next = v.next === undefined ? r.bad(`${at}.next`, 'is needed: the source\'s own cursor, or null at the end') : r.json(v.next, `${at}.next`, CAPS.text * 4);
  return items === undefined || next === undefined ? undefined : { items, next };
}
export function readCards(value: unknown, ctx: ReadContext, at = 'list'): Reading<Part<Card>> {
  const r = new Reader(ctx);
  return done(r, part(r, value, at, (e, a) => item(r, e, a)));
}
export function readCardList(value: unknown, ctx: ReadContext, at = 'cards'): Reading<Card[]> {
  const r = new Reader(ctx);
  return done(r, r.list(value ?? null, at, (e, a) => item(r, e, a), { empty: true }));
}
export function readChapters(value: unknown, ctx: ReadContext, at = 'chapters'): Reading<Part<Chapter>> {
  const r = new Reader(ctx);
  return done(r, part(r, value, at, (e, a) => chapter(r, e, a)));
}
export function readPages(value: unknown, ctx: ReadContext, at = 'pages'): Reading<Page[]> {
  const r = new Reader(ctx);
  const pages = r.list(value ?? null, at, (entry, a): Page | undefined => {
    const v = r.fields(entry, a, ['picture', 'width', 'height']);
    const picture = v && (v.picture === undefined ? r.bad(`${a}.picture`, 'is needed') : r.picture(v.picture, `${a}.picture`, 'page'));
    return v && picture !== undefined ? kept<Page>({ picture, width: r.count(v.width, `${a}.width`), height: r.count(v.height, `${a}.height`) }) : undefined;
  }, { empty: true });
  if (pages && !pages.length) r.bad(at, 'has at least one page');
  return done(r, pages);
}
export function readThumbs(value: unknown, ctx: ReadContext, at = 'thumbs'): Reading<Part<Thumb>> {
  const r = new Reader(ctx);
  return done(r, part(r, value, at, (entry, a): Thumb | undefined => {
    const v = r.fields(entry, a, ['page', 'picture']);
    if (!v) return undefined;
    const page = v.page === undefined ? r.bad(`${a}.page`, 'is needed') : r.count(v.page, `${a}.page`);
    let picture: Thumb['picture'] | undefined;
    if (isObject(v.picture) && 'x' in v.picture) {
      const s = r.fields(v.picture, `${a}.picture`, ['picture', 'x', 'y', 'w', 'h'])!;
      const sheet = r.picture(s.picture, `${a}.picture.picture`, 'cover');
      const [x, y, w, h] = (['x', 'y', 'w', 'h'] as const).map((k) => r.number(s[k], `${a}.picture.${k}`));
      if (sheet === undefined || x === undefined || y === undefined || !w || !h) r.bad(`${a}.picture`, 'is a sheet\'s picture with the piece\'s place and size');
      else picture = { picture: sheet, x, y, w, h };
    } else picture = v.picture === undefined ? r.bad(`${a}.picture`, 'is needed') : r.picture(v.picture, `${a}.picture`, 'cover');
    return page === undefined || picture === undefined ? undefined : { page, picture };
  }));
}
export function readArchive(value: unknown, ctx: ReadContext): Reading<{ url: string }> {
  const r = new Reader({ ...ctx, calls: { cover: false, page: false } });
  const v = r.fields(value, 'archive', ['url']);
  const url = v && (r.picture(v.url ?? null, 'archive.url', 'page') as string | undefined);
  return done(r, url === undefined ? undefined : { url });
}
export function readAccount(value: unknown): Reading<{ name: string } | { none: true }> {
  const r = new Reader(PLAIN);
  if (value === null) return done(r, { none: true as const });
  const v = r.fields(value, 'account', ['name']);
  const name = v && (r.text(v.name, 'account.name') ?? (r.findings.length ? undefined : r.bad('account.name', 'is needed')));
  return done(r, name === undefined ? undefined : { name });
}
export function readRead(value: unknown): Reading<Read | { none: true }> {
  const r = new Reader(PLAIN);
  if (value === null) return done(r, { none: true as const });
  const v = r.fields(value, 'reads', ['ref', 'kept', 'chapter']);
  const ref = v && r.ref(v.ref, 'reads.ref');
  return done(r, !v || ref === undefined ? undefined : kept<Read>({ ref, kept: r.json(v.kept, 'reads.kept'), chapter: v.chapter === undefined ? undefined : r.ref(v.chapter, 'reads.chapter') }));
}

export function readMoved(value: unknown): Reading<Moved | { none: true }> {
  const r = new Reader(PLAIN);
  if (value === null) return done(r, { none: true as const });
  if (typeof value === 'string') return done(r, r.ref(value, 'moved'));
  const v = r.fields(value, 'moved', ['series', 'match']);
  const series = v && r.ref(v.series, 'moved.series');
  const m = v && r.fields(v.match, 'moved.match', ['number', 'kind', 'language', 'posted', 'extra']);
  if (!m) return done<Moved>(r, undefined);
  const number = m.number === undefined ? r.bad('moved.match.number', 'is needed') : r.number(m.number, 'moved.match.number');
  const extra = m.extra === undefined ? undefined : isObject(m.extra) ? r.json(m.extra, 'moved.match.extra') as Record<string, Json> | undefined : r.bad('moved.match.extra', 'is an object');
  const match = kept<Match>({
    number: number!, kind: r.word(m.kind, 'moved.match.kind', ['volume']), language: r.lang(m.language, 'moved.match.language'),
    posted: r.seconds(m.posted, 'moved.match.posted'), extra,
  });
  return done(r, series === undefined || number === undefined ? undefined : { series, match });
}

/**
 * The chapter a moved gallery is, in its series' chapter list: of those of its number and kind (and language, where
 * the match says one), the one posted when it says, else the one whose `extra` holds every value it names, else the
 * first. Null where none is of its number: the gallery stays as it is.
 */
export function matchMoved(match: Match, chapters: readonly Chapter[]): Chapter | null {
  const same = chapters.filter((ch) => ch.number === match.number && (ch.kind === 'volume') === (match.kind === 'volume')
    && (match.language === undefined || ch.language === match.language));
  const holds = (ch: Chapter) => isObject(ch.extra) && Object.entries(match.extra!).every(([key, value]) => sameJson((ch.extra as Record<string, unknown>)[key], value));
  return (match.posted !== undefined ? same.find((ch) => ch.posted === match.posted) : undefined)
    ?? (match.extra ? same.find(holds) : undefined) ?? same[0] ?? null;
}

/** A reading's value where it fits. Where it doesn't, the call fails as 'changed' (L3.1), saying what didn't. */
export function fit<T>(reading: Reading<T>): T {
  const first = reading.findings.find((f) => f.fatal);
  if (first || reading.value === null) throw new SourceError('changed', first ? `${first.at} ${first.says}` : 'the answer doesn\'t fit the model');
  return reading.value;
}

/** What is wrong with a ref a new source gives (S1.13), or null. An existing source's refs stay as they are. */
export function refFault(ref: string): string | null {
  if (!ref || ref.length > CAPS.ref) return `is 1 to ${CAPS.ref} characters`;
  if (!/^[A-Za-z0-9][A-Za-z0-9._~:-]*$/.test(ref)) return 'starts with a letter or a digit, and holds letters, digits and . _ ~ : -';
  if (/^[0-9]{13,}$/.test(ref)) return 'is never 13 or more digits alone: that is the app\'s own id space';
  if (/^(?:https?|ftp):/i.test(ref) || /^www\./i.test(ref)) return 'is never an address';
  return null;
}
/** What is wrong with a short id (S1.14), or null. */
export const shortIdFault = (short: string): string | null => (/^[A-Za-z0-9_-]{1,24}$/.test(short) ? null : 'is 1 to 24 characters from A-Z a-z 0-9 _ -');

/** The fields of the model an answer fills, by the names a manifest's `gives` uses. */
export function givenBy(answer: Item): Set<string> {
  const out = new Set<string>();
  for (const [name, value] of Object.entries(answer)) {
    if (name === 'ref' || name === 'title' || name === 'extra') continue;
    if (name === 'counts' || name === 'stats') for (const inner of Object.keys(value as object)) out.add(`${name}.${inner}`);
    else out.add(name);
  }
  for (const ch of answer.chapters ?? []) for (const name of givenByChapter(ch)) out.add(name);
  return out;
}
export function givenByChapter(ch: Chapter): Set<string> {
  return new Set(Object.keys(ch).filter((name) => name !== 'ref' && name !== 'extra').map((name) => `chapter.${name}`));
}
