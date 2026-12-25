// today.ts — the installed sources answered in the shapes the Browse page speaks today (app/js/sources/README.md,
// and app/js/browse-helper.js's notes), from the model the library's host half speaks (src/sources/types.ts). The one
// place the two meet: what today's shapes can show is mapped, the rest is dropped, and changing Browse over to the
// model removes this file.
//
// A call arrives as the page asks a helper's source, `call(source, call, args)` (`source` null: of all of them):
//   sources()                              → [{ id, name, names?, unreleased?, lists, search, filters?, layout?, sorts?, tags?, detailsApart,
//                                            signIn?, quality? }]: `signIn` where its site is signed in to in Shiori Desktop's
//                                            window, `quality` where its pictures come in more than one (./quality.ts)
//   list(kind, next, details?, how?)       → { items: [{ ref, title, cover?, details?, short? }], next }
//   search(query, next, details?, how?)    → the same
//   item(ref)                              → a work { ref, title, cover?, details?, direction?, length?, thumbs?, short?, extra?,
//                                            versions }, or a series, the same with `chapters: [{ ref, title, locked, length?,
//                                            thumbs?, extra? }]` for length and thumbs
//   thumbs(ref, next)                      → { items: [{ page, picture }], next }
//   cover(value)                           → { bytes, type }
//   link(ref)                              → an address, or null
//   account()                              → { name }: who is signed in to its site, or null for no one (and for a
//                                            source with no such sign-in, which isn't asked). A sign-in kept here counts
//                                            where its site names no one or the source can't say (`account` not offered):
//                                            { name: '' }, signed in with no name
//   length(ref)                            → how many pages a work or a chapter has: its page list's
//   refresh()                              → null: its lists and searches are asked of the site again from now on
//   read(gallery, page, ahead?)            → null: the library's gallery of the source read at that page (./reading.ts),
//                                            `ahead` pages kept ready each way ('all': the whole of it)
//   leave(gallery)                         → null: the reader left it
//   quality(gallery?, choose?)             → what a download asks: { options: [{ id, name, names? }], chosen, held }, the
//                                            qualities, the best first, the one chosen for every download (null: asked each
//                                            time) and the one the gallery's pages are in (null: it has none); null where
//                                            there is no choice. With `choose` (one of them), chosen from now on
//   reads(address), of all of them        → { source, ref }, or null
// A picture (a cover, a thumbnail) is handed out as a value of its own, the model's picture as JSON, and taken back
// by cover(). `short` is the short id shown for a card or an item. Card details: a source whose list answers carry
// them (`details: 'inline'`) gives them with its cards; one whose cards cost requests of their own (`'apart'`) is listed
// `detailsApart`, so the page asks the part again told its details show, and they come from `detailsOf` over the same
// cards (the list's answer is kept), behind everything else on the source. One whose cards cost a request each (`'each'`)
// is listed `detailsApart: 'each'`: the page names one card of the part by its ref (`details` that ref), and is answered
// that card alone, so each shows as soon as it is known.
// A call on a ref is handed what the source kept of it (./reading.ts known). What a gallery made from an item stores of
// the source's own: its `extra` (a chapter's, and its series' item's), as the source gave it, and `versions`, the
// source's version (null: a working folder's, which has none) and the spec's that read it (L6.2).
import { LANG_NAME_TO_CODE } from '../../app/js/gallery-model.js';
import { firstLanguage } from '../../app/js/storage/series-members.js';
import { asSourceError, SourceError } from '../sources/errors.ts';
import type { Source } from '../sources/source.ts';
import { readAddress } from '../sources/templates.ts';
import { SPEC, type Card, type Chapter, type Filter, type How, type Item, type Json, type List, type Manifest, type Option, type Part, type Picture, type Published,
  type Role, type TagKind, type Text, type Thumb } from '../sources/types.ts';
import type { Listed } from './desktop.ts';
import type { Installed } from './host.ts';
import { qualitySetting } from './quality.ts';
import type { Reading } from './reading.ts';

type Named = string | { id: string; name: string };
export interface TodaySource {
  id: string; name: string; names?: Record<string, string>; unreleased?: true;
  lists: Named[]; search: boolean; filters?: TodayFilter[]; layout?: string[][]; sorts?: Named[]; tags?: string[]; detailsApart: boolean | 'each'; signIn?: true; quality?: true; languages?: true;
}
type TodayOption = string | { id: string; name: string; hint?: string };
export interface TodayFilter extends Pick<Filter, 'id' | 'kind' | 'on' | 'default' | 'look' | 'columns' | 'of' | 'min' | 'max' | 'exclude' | 'match' | 'matchOut'> {
  name?: string; options?: TodayOption[]; groups?: { id: string; name: string; options: TodayOption[] }[];
}
export interface Tagged { type: string; name: string }
export interface Details { numPages?: number; numChapters?: number; tags?: Tagged[]; japanese?: string; posted?: number }
export interface Entry { ref: string; title: string; cover?: string; details?: Details; short?: string }
export interface TodayItem extends Entry {
  direction?: string; length?: number; thumbs?: boolean; extra?: Json;
  languages?: string[];
  /** A single work's own language, where its source links others of it, and those (S2.12): each a work of its own. */
  language?: string; others?: { ref: string; title?: string; language?: string }[];
  chapters?: { ref: string; title: string; locked: boolean; number?: number; kind?: 'volume'; language?: string; groups?: string[]; posted?: number; length?: number; thumbs?: boolean; extra?: Json }[];
}
export interface TodayThumb { page: number; picture: string | { picture: string; x: number; y: number; w: number; h: number } }
/** `page`, with the code `check`: the site's page a person passes what it shows them first on. */
export type Reply = { ok: true; value: unknown } | { ok: false; code: string; message: string; page?: string };

const named = (list: List): Named => (typeof list === 'string' ? list : { id: list.id, name: list.name });

/** An installed source as Browse lists it; null for one that can't run here (its reasons stay in the list). */
export function sourceOf(p: Listed): TodaySource | null {
  const m = p.manifest;
  if (!m || p.unavailable.length) return null;
  return {
    id: p.id, name: m.name, ...(m.names ? { names: m.names } : {}), ...(p.unreleased ? { unreleased: true } : {}),
    lists: m.lists.map(named), search: !!m.search,
    ...(m.filters ? { filters: m.filters.map(filterOf) } : {}), ...(m.layout ? { layout: m.layout } : {}),
    ...(m.search?.sorts ? { sorts: m.search.sorts.map(named) } : {}),
    ...(searched(m).length ? { tags: searched(m) } : {}),
    detailsApart: m.details === 'each' ? 'each' : m.details === 'apart',
    ...(signsIn(p) ? { signIn: true } : {}), ...(qualitySetting(m) ? { quality: true } : {}), ...(languageOptions(m).length ? { languages: true } : {}),
  };
}
/** Whether its site is signed in to in a window of Shiori Desktop's: its manifest's sign-in is the site's page there or
 * its cookies pasted into one, and the main process, which read the package, doesn't say it runs signed out. */
const signsIn = (p: Listed) => (p.manifest?.auth?.kind === 'window' || p.manifest?.auth?.kind === 'cookies') && !p.without.some((r) => r.why === 'sign-in');
const optionOf = (o: Option): TodayOption => (typeof o === 'string' ? o : { id: o.id, name: o.name, ...(o.hint ? { hint: o.hint } : {}) });
const filterOf = ({ names: _, name, options, groups, ...f }: Filter): TodayFilter => ({
  ...f, ...(name ? { name } : {}), ...(options ? { options: options.map(optionOf) } : {}),
  ...(groups ? { groups: groups.map((g) => ({ id: g.id, name: g.name, options: g.options.map(optionOf) })) } : {}),
});

// The library's types of tag for the model's kinds; a kind not here isn't shown. The search takes those whose name
// is the same in both.
const TYPES: Partial<Record<TagKind, string>> = {
  tag: 'tag', 'tag:female': 'tag:female', 'tag:male': 'tag:male', 'tag:mixed': 'tag', genre: 'tag', theme: 'tag',
  demographic: 'tag', format: 'tag', other: 'tag', parody: 'parody', character: 'character', group: 'group', cosplayer: 'artist',
};
const SEARCHED: TagKind[] = ['tag', 'tag:female', 'tag:male', 'parody', 'character', 'group'];
// The roles the library calls an artist.
const ARTIST: Role[] = ['story', 'art', 'author'];
// The role an artist pressed or typed is searched by: the first the search finds a person by that the library calls one.
const artistRole = (m: Manifest) => m.search?.people?.find((role) => ARTIST.includes(role));
/** The library's types of tag a source's search takes: its tags' of a kind both have, `artist` where it finds a person the
 * library calls one, and `language` where it finds a work by a language. */
const searched = (m: Manifest): string[] => [...(m.search?.tags ?? []).filter((kind) => SEARCHED.includes(kind)),
  ...(artistRole(m) ? ['artist'] : []), ...(m.search?.languages?.length ? ['language'] : [])];
// A language's name as the library's language tags have it, by its code (the first name for a code), else by its
// primary part.
const LANGUAGES = new Map<string, string>();
for (const [name, code] of Object.entries(LANG_NAME_TO_CODE as Record<string, string>)) if (!LANGUAGES.has(code.toLowerCase())) LANGUAGES.set(code.toLowerCase(), name);
const languageName = (code: string) => LANGUAGES.get(code.toLowerCase()) ?? LANGUAGES.get(code.split('-')[0]!.toLowerCase());

/** One title to show: the plain one, else the English, else the Japanese in Latin letters, else the first. */
export const titleOf = (text: Text): string => (typeof text === 'string' ? text : text.en ?? text['ja-Latn'] ?? Object.values(text)[0] ?? '');
const japaneseOf = (item: Item, m: Manifest): string | undefined => {
  const ja = typeof item.title === 'string' ? (m.defaults?.title === 'ja' ? item.title : undefined) : item.title.ja;
  const found = ja ?? item.altTitles?.find((t) => t.lang === 'ja')?.text;
  return found && found !== titleOf(item.title) ? found : undefined;
};

/** A card's or an item's tags in the library's types: its category, rating and language (the manifest's where it says
 * none), its artists, then its tags. */
export function tagsOf(x: Card, m: Manifest): Tagged[] {
  const out: Tagged[] = [];
  const add = (type: string, name: string | undefined) => { if (name && !out.some((t) => t.type === type && t.name === name)) out.push({ type, name }); };
  add('category', x.category ?? m.defaults?.category);
  add('rating', x.rating ?? m.defaults?.rating);
  const language = x.language ?? m.defaults?.language;
  add('language', language && languageName(language));
  for (const person of x.people ?? []) if (!person.roles?.length || person.roles.some((r) => ARTIST.includes(r))) add('artist', person.name);
  for (const tag of x.tags ?? []) { const type = TYPES[tag.kind]; if (type) add(type, tag.name); }
  return out;
}
/** Its details in today's terms: an item's (`whole`) with its Japanese title and when it was posted. */
export function detailsOf(x: Item, m: Manifest, whole = false): Details | undefined {
  const tags = tagsOf(x, m), japanese = whole ? japaneseOf(x, m) : undefined;
  const details: Details = {
    ...(x.counts?.pages !== undefined ? { numPages: x.counts.pages } : {}),
    ...(x.counts?.chapters !== undefined ? { numChapters: x.counts.chapters } : {}),
    ...(tags.length ? { tags } : {}),
    ...(japanese ? { japanese } : {}),
    ...(whole && x.posted !== undefined ? { posted: x.posted } : {}),
  };
  return Object.keys(details).length ? details : undefined;
}

/** A picture as a value Browse hands back to cover(). */
export const pictureValue = (picture: Picture) => JSON.stringify(picture);
function pictureOf(value: unknown): Json {
  try { return JSON.parse(String(value)) as Json; } catch { throw new SourceError('not-found', 'no such picture'); }
}

export function cardOf(card: Card, m: Manifest, short?: string): Entry {
  const details = detailsOf(card, m);
  return { ref: card.ref, title: titleOf(card.title), ...(card.cover !== undefined ? { cover: pictureValue(card.cover) } : {}),
    ...(details ? { details } : {}), ...(short !== undefined ? { short } : {}) };
}
/** A chapter's row: its number and its title, else its ref; the number alone, its kind, its language, the groups it is by
 * and when it was posted, where the source says them; its page count where the list says it, and its `extra`. */
export const chapterOf = (c: Chapter) => ({ ref: c.ref, title: [c.number !== undefined ? `#${c.number}` : '', c.title ?? ''].filter(Boolean).join(' ') || c.ref, locked: !!c.lock,
  ...(c.number !== undefined ? { number: c.number } : {}), ...(c.kind ? { kind: c.kind } : {}),
  ...(c.language ? { language: c.language } : {}), ...(c.groups?.length ? { groups: c.groups } : {}), ...(c.posted !== undefined ? { posted: c.posted } : {}),
  ...(c.pages !== undefined ? { length: c.pages } : {}), ...(c.thumbs ? { thumbs: true } : {}), ...(c.extra !== undefined ? { extra: c.extra } : {}) });
// The options of a source's setting `languages`, and the one of them a language is (their ids are in small letters).
const languageOptions = (m: Manifest) => m.settings?.find((s) => s.id === 'languages' && s.kind === 'many')?.options?.map((o) => (typeof o === 'string' ? o : o.id)) ?? [];
const optionFor = (m: Manifest, language: string) => languageOptions(m).find((o) => o.toLowerCase() === language.toLowerCase());
/** An item: a series with its chapters (`chapters` its roster), else a single work (`chapters` null). */
export function itemOf(item: Item, chapters: Chapter[] | null, m: Manifest, short?: string): TodayItem {
  // The languages it has chapters in that its list can be asked in (S2.5).
  const languages = chapters ? item.languages?.filter((l) => optionFor(m, l)) ?? [] : [];
  const others = chapters ? [] : (item.related ?? []).filter((r) => r.relation === 'translation').map(({ ref, title, language }) => ({ ref, ...(title ? { title } : {}), ...(language ? { language } : {}) }));
  const direction = item.direction ?? m.defaults?.direction, details = detailsOf(item, m, true);
  const { details: _card, ...card } = cardOf(item, m, short);
  return {
    ...card, ...(details ? { details } : {}), ...(direction ? { direction } : {}), ...(item.extra !== undefined ? { extra: item.extra } : {}), ...(languages.length ? { languages } : {}),
    ...(chapters ? { chapters: chapters.map(chapterOf) }
      : { ...(item.counts?.pages !== undefined ? { length: item.counts.pages } : {}), ...(item.thumbs ? { thumbs: true } : {}),
        ...(others.length ? { ...(item.language ? { language: item.language } : {}), others } : {}) }),
  };
}
export const thumbOf = (t: Thumb): TodayThumb => ({ page: t.page, picture: typeof t.picture === 'object' && t.picture !== null && !Array.isArray(t.picture) && 'x' in t.picture
  ? { ...(t.picture as { x: number; y: number; w: number; h: number }), picture: pictureValue((t.picture as { picture: Picture }).picture) } : pictureValue(t.picture) });

/**
 * Today's `how` ({ filters?, sort?, tags?: [{ type, name }] }) as the model's: an artist as a person by the role `m`'s
 * search finds one by, a language by its name as the language's code; undefined where it says nothing, and null where
 * it asks what the search can't find by (a language it doesn't name).
 */
export function howOf(how: unknown, m: Manifest): How | undefined | null {
  const h = (how ?? {}) as { filters?: Record<string, Json>; sort?: string; tags?: { type: string; name: string }[] };
  const tags = (h.tags ?? []).filter((t) => t.type !== 'artist' && t.type !== 'language').map((t) => ({ kind: t.type as TagKind, name: t.name }));
  const role = artistRole(m);
  const people = role ? (h.tags ?? []).filter((t) => t.type === 'artist').map((t) => ({ name: t.name, role })) : [];
  const languages = (h.tags ?? []).filter((t) => t.type === 'language').map((t) => (LANG_NAME_TO_CODE as Record<string, string>)[t.name.toLowerCase()]);
  if (languages.length > 1 || languages.some((code) => !code || !m.search?.languages?.includes(code))) return null;
  const out: How = { ...(h.filters ? { filters: h.filters } : {}), ...(h.sort ? { sort: h.sort } : {}),
    ...(tags.length ? { tags } : {}), ...(people.length ? { people } : {}), ...(languages[0] ? { language: languages[0] } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/**
 * A failure as Browse words it: the model's codes, those today's page has no line for as `unavailable`. A check is one
 * a person can pass where it names the page they pass it on.
 */
export function failureOf(thrown: unknown): { code: string; message: string; page?: string } {
  const e = asSourceError(thrown);
  if (e.code === 'check' && e.page) return { code: 'check', message: e.message, page: e.page };
  return { code: ['check', 'banned', 'quota'].includes(e.code) ? 'unavailable' : e.code, message: e.message };
}

/** One call of the page's, answered. */
export async function reply(reading: Reading, source: string | null, call: string, args: unknown[]): Promise<Reply> {
  try { return { ok: true, value: await answer(reading, source, call, args) }; } catch (e) { return { ok: false, ...failureOf(e) }; }
}

async function answer(reading: Reading, source: string | null, call: string, args: unknown[]): Promise<unknown> {
  const { installed } = reading;
  if (source === null) {
    if (call === 'sources') return (await installed.listed()).map(sourceOf).filter(Boolean);
    if (call === 'reads') return readsOf(installed, String(args[0]));
    throw new SourceError('not-found', `no call ${call}`);
  }
  const found = await installed.find(source);
  const { manifest: m, version } = found;
  const text = (i: number) => String(args[i] ?? '');
  const next = (args[1] ?? null) as Json;
  const short = (s: Source, ref: string) => s.shortId(ref).catch(() => undefined);
  const part = async (s: Source, asked: Promise<Part<Card>>) => {
    const { items, next: after } = await asked;
    const wanted = typeof args[2] === 'string' ? items.filter((card) => card.ref === args[2]) : items;
    const told = !!args[2] && (m.details === 'apart' || m.details === 'each') && wanted.length > 0;
    const cards = told ? await s.detailsOf(wanted) : wanted;
    reading.cards(source, cards);
    return { items: await Promise.all(cards.map(async (card) => cardOf(card, m, await short(s, card.ref)))), next: after };
  };
  const known = () => reading.known(source, text(0));
  switch (call) {
    case 'list': return installed.use(source, (s) => part(s, s.list(text(0), next, howOf(args[3], m) ?? undefined)));
    case 'search': {
      const how = howOf(args[3], m);
      // (A language the search can't find a work in finds nothing.)
      return how === null ? { items: [], next: null } : installed.use(source, (s) => part(s, s.search(text(0), next, how)));
    }
    case 'item': return installed.use(source, async (s) => {
      const { language, first } = (args[1] ?? {}) as { language?: string; first?: string };
      const item = await s.item(text(0), (await known()).kept, language ? { settings: { languages: [optionFor(m, language) ?? language] } } : {});
      // None chosen, every language: the chapters then come in the one read first (`first`, the app's own, before English and
      // Japanese), the others listed, each asked for as it is picked.
      const every = !language && languageOptions(m).length > 0 && !(await installed.chosen(source, 'languages') as string[] | null)?.length;
      const one = language ?? (every ? firstLanguage((item.languages ?? languageOptions(m)).filter((l) => optionFor(m, l)), first ? [first] : []) : undefined);
      const roster = m.kind === 'works' ? [] : await s.roster(item, one ? { settings: { languages: [optionFor(m, one) ?? one] } } : {});
      reading.item(source, item, roster);
      return { ...itemOf(item, m.kind === 'series' || roster.length ? roster : null, m, await short(s, item.ref)), versions: { source: version, spec: SPEC } };
    });
    case 'thumbs': return installed.use(source, async (s) => {
      const { items, next: after } = await s.thumbs(text(0), next, (await known()).kept);
      return { items: items.map(thumbOf), next: after };
    });
    case 'cover': return installed.use(source, async (s) => {
      const { bytes, type } = await s.coverPicture(pictureOf(args[0]));
      return { bytes, type };
    });
    case 'link': return installed.use(source, async (s) => {
      const { kept, chapter } = await known();
      return s.link(text(0), kept, chapter ? 'chapter' : 'item');
    });
    case 'length': return installed.use(source, async (s) => (await s.pages(text(0), (await known()).kept)).length);
    case 'account': {
      if (!signsIn(found)) return null;
      const who = await installed.use(source, async (s) => (s.has.has('account') ? s.account() : null));
      return who ?? ((await installed.signedIn(source)) ? { name: '' } : null);
    }
    case 'refresh': return installed.use(source, async (s) => { s.refresh(); return null; });
    case 'read': return reading.read(source, text(0), Number(args[1]), args[2] === 'all' ? Infinity : typeof args[2] === 'number' ? args[2] : undefined);
    case 'leave': return reading.leave(source, text(0));
    case 'quality': {
      const setting = qualitySetting(m);
      if (!setting) return null;
      if (typeof args[1] === 'string') await installed.choose(source, setting.id, args[1]);
      return { options: (setting.options ?? []).map((o) => (typeof o === 'string' ? { id: o, name: o } : { id: o.id, name: o.name ?? o.id, ...(o.names ? { names: o.names } : {}) })),
        chosen: await installed.chosen(source, setting.id), held: args[0] == null ? null : (await reading.quality(source, text(0)))?.held ?? null };
    }
    default: throw new SourceError('not-found', `no call ${call}`);
  }
}

// Whose item a pasted address is: each source's templates first, which open nothing; a source's own `reads` only
// where its templates can't say and it has one (or doesn't say which calls it has: a working folder's).
async function readsOf(installed: Installed, address: string): Promise<{ source: string; ref: string } | null> {
  for (const p of await installed.listed()) {
    const m = p.manifest;
    if (!m || p.unavailable.length) continue;
    const calls = (m as Partial<Published>).calls;
    const read = readAddress(m, address)
      ?? (!calls || calls.includes('reads') ? await installed.use(p.id, (s) => s.reads(address)).catch(() => null) : null);
    if (read) return { source: p.id, ref: read.ref };
  }
  return null;
}
