// types.ts — the source spec's shapes, as code. A source answers in the model's shapes, declares itself in a
// manifest, and is handed the handles; this file is all three, and the lists of words each field may hold.
// Nothing here runs but those lists. A list that can grow is read leniently (model.ts): a word this version
// doesn't know reads as the list's general one.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** A BCP 47 code: 'en', 'ja', 'ja-Latn', 'zh-Hans'. */
export type Lang = string;
/** An absolute https address. */
export type Address = string;
/** A host pattern (hosts.ts). */
export type HostPattern = string;
export interface Named { name: string; names?: Record<Lang, string> }

// ── The model ──

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const ROLES = ['story', 'art', 'author', 'original', 'translator'] as const;
export const TAG_KINDS = ['tag', 'tag:female', 'tag:male', 'tag:mixed', 'genre', 'theme', 'demographic', 'format',
  'parody', 'character', 'group', 'cosplayer', 'magazine', 'publisher', 'event', 'location', 'other'] as const;
// The categories and ratings the app ships. Both lists are extended by the sources that offer more: a word
// outside these is declared in that source's manifest (`words`), with the name to show, and is known from then
// on. So the app's own code carries no word its sources didn't bring.
export const CATEGORIES = ['manga', 'doujinshi', 'manhwa', 'manhua', 'novel', 'artist cg', 'game cg', 'image set',
  'cosplay', 'western', 'anime', 'misc'] as const;
/** In order, mildest first. A rating a source declares ranks above every one of these. */
export const RATINGS = ['safe', 'suggestive'] as const;
export const STATUSES = ['ongoing', 'completed', 'hiatus', 'cancelled'] as const;
export const RELATIONS = ['similar', 'translation', 'newer', 'older', 'prequel', 'sequel', 'other'] as const;
export const LOCK_KINDS = ['paid', 'rental', 'sign-in', 'early', 'external'] as const;
export const DIRECTIONS = ['rtl', 'ltr', 'vertical'] as const;

export type Weekday = typeof WEEKDAYS[number];
export type Role = typeof ROLES[number];
export type TagKind = typeof TAG_KINDS[number];
export type Category = typeof CATEGORIES[number] | (string & {});
export type Rating = typeof RATINGS[number] | (string & {});
export type Status = typeof STATUSES[number];
export type Relation = typeof RELATIONS[number];
export type LockKind = typeof LOCK_KINDS[number];
export type Direction = typeof DIRECTIONS[number];

/** One text, or the same text by language. */
export type Text = string | Record<Lang, string>;
/** Seconds since 1970, UTC. */
export type Seconds = number;
/** An address the library fetches, or a value for the source's own `cover()` / `page()`. */
export type Picture = Address | Json;
export interface Stats { score?: number; votes?: number; favourites?: number; views?: number; rank?: number }

export interface Item {
  ref: string;
  title: Text;
  altTitles?: { lang?: Lang; text: string }[];
  description?: Text;
  cover?: Picture;
  people?: { name: string; roles?: Role[] }[];
  tags?: { kind: TagKind; name: string }[];
  category?: Category;
  rating?: Rating;
  status?: Status;
  years?: { start?: number; end?: number };
  posted?: Seconds;
  updated?: Seconds;
  language?: Lang;
  original?: Lang;
  /** The languages a series has chapters in, whichever were chosen. */
  languages?: Lang[];
  counts?: { pages?: number; chapters?: number; volumes?: number };
  direction?: Direction;
  schedule?: Weekday[];
  links?: { site: string; id?: string; url: Address }[];
  /** `language`: a `translation`'s own (S2.12). */
  related?: { ref: string; relation: Relation; title?: string; language?: Lang }[];
  uploader?: string;
  chapters?: Chapter[];
  pageHints?: { width: number; height: number }[];
  thumbs?: boolean;
  stats?: Stats;
  extra?: Json;
}
/** An item as a list or a search gives it: the same shape, with whatever of it the list's answer carries. */
export type Card = Item;

export interface Chapter {
  ref: string;
  kind?: 'volume';
  number?: number;
  volume?: number;
  title?: string;
  posted?: Seconds;
  groups?: string[];
  language?: Lang;
  pages?: number;
  /** A lock whose kind this version doesn't know has none: locked, with no more said. */
  lock?: { kind?: LockKind; freeAt?: Seconds };
  thumbnail?: Picture;
  thumbs?: boolean;
  extra?: Json;
}

// ── The calls ──

export interface Part<T> { items: T[]; next: Json }
export interface Page { picture: Picture; width?: number; height?: number }
export interface Thumb { page: number; picture: Picture | { picture: Picture; x: number; y: number; w: number; h: number } }
/** What a list or a search is asked with: a person by a role `search.people` names, a language one of `search.languages`. */
export interface How {
  filters?: Record<string, Json>; sort?: string;
  tags?: { kind: TagKind; name: string }[];
  people?: { name: string; role: Role }[];
  language?: Lang;
}
export interface Read { ref: string; kept?: Json; chapter?: string }
/**
 * Where a gallery kept under an older ref lives now: today's ref, or, where no rule turns the old ref into
 * today's, the series it is in and what finds it in that series' chapter list (`matchMoved`).
 */
export type Moved = string | { series: string; match: Match };
export interface Match {
  number: number;
  /** A volume. Left out: a chapter. */
  kind?: 'volume';
  language?: Lang;
  /** When it was posted, where the gallery kept it: of several of its number, the one posted then. */
  posted?: Seconds;
  /** Values its `extra` holds: of several of its number, the one that holds them all. */
  extra?: Record<string, Json>;
}

/** What `open` answers. Every call that reaches the site is asynchronous; the last five make no request. */
export interface Calls {
  list(kind: string, next: Json, how?: How): Promise<Part<Card>>;
  search?(query: string, next: Json, how?: How): Promise<Part<Card>>;
  detailsOf?(cards: Card[]): Promise<Card[]>;
  item(ref: string, kept?: Json): Promise<Item>;
  chapters?(ref: string, next: Json, kept?: Json): Promise<Part<Chapter>>;
  pages(ref: string, kept?: Json): Promise<Page[]>;
  page?(picture: Json): Promise<PictureAnswer>;
  cover?(picture: Json): Promise<PictureAnswer>;
  thumbs?(ref: string, next: Json, kept?: Json): Promise<Part<Thumb>>;
  archive?(ref: string, kept?: Json): Promise<{ url: Address }>;
  account?(): Promise<{ name: string } | null>;
  derive(kept: Json): Derived | null;
  link?(ref: string, kept?: Json): Address | null;
  reads?(address: Address): Read | null;
  shortId?(ref: string): string;
  moved?(ref: string, kept: Json): Moved | null;
}
/**
 * What `derive` answers of a kept record: the item as far as the record holds it. A field it lacks is left out, `ref` and
 * `title` among them, and the gallery keeps its own; null where it holds nothing the source can read (calls.md).
 */
export type Derived = Omit<Item, 'ref' | 'title'> & Partial<Pick<Item, 'ref' | 'title'>>;
export const CALLS = ['list', 'search', 'detailsOf', 'item', 'chapters', 'pages', 'page', 'cover', 'thumbs', 'archive',
  'account', 'derive', 'link', 'reads', 'shortId', 'moved'] as const;
export type CallName = typeof CALLS[number];
/** The calls that make no request and wait for nothing. */
export const PLAIN_CALLS: readonly CallName[] = ['derive', 'link', 'reads', 'shortId', 'moved'];

/** `source.ts`'s default export. `site` is the manifest's `site`, for a site of a family. */
export type Open = (h: Handles, site: Record<string, Json>) => Calls;
/** `site.ts`'s default export: like `open`, handed the family's own calls, answering only what it replaces. */
export type OpenSite = (h: Handles, site: Record<string, Json>, family: Calls) => Partial<Calls>;

export interface Handles {
  fetch(url: Address, o?: FetchOptions): Promise<Answer>;
  picture(url: Address, o?: { see?: number[] }): Promise<PictureAnswer>;
  arrange(picture: PictureAnswer, moves: Move[]): Promise<PictureAnswer>;
  page(name: string, route: string, value?: Json): Promise<Json>;
  cache: {
    get(key: string): Promise<Json | undefined>;
    set(key: string, value: Json, seconds: number): Promise<void>;
    drop(key: string): Promise<void>;
  };
  setting(id: string): Promise<Json>;
  tell(url: Address, json: Json): void;
}
export const SOURCE_HEADERS = ['accept', 'x-requested-with', 'range'] as const;
export interface FetchOptions {
  method?: 'GET' | 'POST';
  json?: Json;
  form?: Record<string, string>;
  headers?: { accept?: string; 'x-requested-with'?: string; range?: string };
  as?: 'text' | 'json' | 'bytes';
  see?: number[];
}
export interface Answer {
  url: Address;
  status: number;
  headers: Record<string, string>;
  text?: string; json?: Json; bytes?: ArrayBuffer;
  total?: number;
}
export interface PictureAnswer {
  bytes: ArrayBuffer;
  type: string;
  width: number; height: number;
  took: number;
  headers: Record<string, string>;
}
export type Move = [x: number, y: number, width: number, height: number, toX: number, toY: number];

// ── On the site's own pages (capture.ts) ──

/** `capture.ts`'s default export. */
export type OpenCapture = (at: Place) => Capture;
/** What `capture.ts` is handed of the page it reads. */
export interface Place {
  /** The item or chapter an address is the page of, as the source itself says (`reads`). */
  reads(address: string): Read | null;
}
/** What `capture.ts` answers of the page it is in, each time from the page as it stands. It makes no request and changes nothing. */
export interface Capture {
  /** The pictures of the site's reader, as a CSS selector: `page` is asked of these alone. */
  pictures: string;
  /** The item, or the chapter, open on the page. Left out: what the page's address is the page of. */
  open?(): Read | null;
  /** The page `img` shows, from 1, or how else it is told; null where it shows none. */
  page(img: HTMLImageElement): number | Shows | null;
  /** What the page lists; null where it is no list. Left out: the site has none worth reading. */
  listed?(): Listed[] | null;
}
/** Which page a picture is, by one of the two. */
export interface Shows {
  /** Its number, from 1. */
  n?: number;
  /** Text only that page's `picture` holds, of those `pages` answers: for a site that names its files and not their place. */
  holds?: string;
  /** Beside its number, the page's `picture`, as `pages` answers it, where the site's page says all of it. */
  picture?: Json;
  /** The address it was loaded from (`https:` or `blob:`), where that is the very file `pages` answers for the page. */
  file?: string;
}
/** A card of a list on the site. `link`: its own page's address, said where the manifest's `link` doesn't say it. */
export interface Listed { ref: string; link?: Address; title?: string; cover?: Address }

// ── Errors ──

export const CODES = ['unavailable', 'throttled', 'not-found', 'sign-in', 'check', 'banned', 'quota', 'changed'] as const;
export type Code = typeof CODES[number];

// ── The manifest ──

export interface Manifest {
  spec: string;
  id: string;
  name: string;
  names?: Record<Lang, string>;
  home: Address;
  /** The site's own icon, at a lasting address; for a site with none, a mark of the package's own (an SVG `data:`). */
  icon?: Address;
  kind: 'works' | 'series' | 'both';
  adult: boolean;
  languages: Lang[];
  family?: string;
  site?: Record<string, Json>;

  hosts: (HostPattern | HostRule)[];
  signs?: Sign[];
  pace: Pace;
  buckets?: Bucket[];
  shares?: string;
  rates?: Rates;
  pages?: SitePage[];

  lists: List[];
  search?: Search;
  filters?: Filter[];
  /** The filters' rows, by their ids: one a row, or two side by side. None: each a row of its own. */
  layout?: string[][];
  details?: 'inline' | 'apart' | 'each';
  refs: { item: RefRule; chapter?: RefRule };
  defaults?: Defaults;
  words?: Words;
  gives: string[];

  auth?: Auth;
  settings?: Setting[];

  continuity?: Continuity;
  na?: Record<string, { reason: string; evidence: string }>;
}
/** What the release job adds. An author never writes these. */
export interface Published extends Manifest { /** version.ts. */ version: string; calls: CallName[]; needs: Need[]; sourceHash: string }
export const NEEDS = ['page', 'check'] as const;
export type Need = typeof NEEDS[number];

export interface HostRule {
  host: HostPattern;
  referer?: Address;
  origin?: string;
  session?: boolean;
  as?: 'browser' | 'client';
  retry?: { on: number[]; wait: number; times: number };
  sees?: string[];
}
export const SIGN_KINDS = ['throttled', 'banned', 'quota', 'sign-in', 'check', 'not-found', 'unavailable'] as const;
export interface Sign {
  is: typeof SIGN_KINDS[number];
  on?: HostPattern[];
  status?: number | number[];
  header?: string;
  value?: string;
  text?: string;
  empty?: true;
  redirect?: string;
  wait?: number | { header: string };
  /**
   * For `check`: the site's page a person opens to pass it, where no site page earns the pass. `{url}`: the address of
   * the request that met the sign, where the site shows its check in place of the page asked for.
   */
  page?: Address | '{url}';
}
export interface SitePage {
  name: string;
  url: Address;
  run?: string;
  at?: 'start' | 'ready';
  routes?: string[];
  earns?: 'session' | Token;
  /** Hosts besides the declared ones the page itself may load from (its scripts, styles, a check's frame). */
  hosts?: HostPattern[];
  /**
   * The page does its work only once a check the site shows in it is passed (a challenge before its own scripts give
   * what it's asked for): it needs a host whose pages pass that check (`needs` holds `check`).
   */
  check?: true;
}
/** What the host hands a site page's function with its route and value: `(route, value, page)`. */
export interface PageHandles {
  /**
   * Asks `read` until it gives a value (not undefined or null), and gives it; undefined once `within` milliseconds have
   * passed with none (10 seconds at the most, the default). For a value the site's page sets in its own time, such as a
   * token its check leaves in its storage: `page.ts` has no timers of its own.
   */
  wait<T>(read: () => T | null | undefined | Promise<T | null | undefined>, within?: number): Promise<T | undefined>;
}
/**
 * The requests a token goes on (`on`): each a host pattern alone (every request to it), a host with a path's start as
 * a bucket's `match` is ("api.example.org/books/data/"), or a Scope, which names a method and a path's pattern too.
 */
export interface Token { from: string; param?: string; header?: string; on: (string | Scope)[]; refused: number[] }
/** Requests named as a bucket names the ones it holds (traffic.md): a host and a path's start, a method, a path's pattern. */
export interface Scope { match: string; method?: 'GET' | 'POST'; path?: string }

export type Basis =
  | { from: 'published'; url: Address }
  | { from: 'reference'; url: Address }
  | { from: 'measured'; date: string }
  | { from: 'default' };
export interface Pace { interval?: number; jitter?: number; images?: number; concurrency?: number; basis: Basis }
export interface Bucket extends Scope {
  interval?: number;
  perMinute?: number;
  hold?: { remaining: string; resume: string };
  basis: Basis;
}
export interface Rates { ahead?: number; pages?: number; jobs?: number }

export type List = string | (Named & { id: string });
/** `people`: the roles a person is found by in its search; `languages`: the languages a work is found in. */
export interface Search { tags?: TagKind[]; people?: Role[]; languages?: Lang[]; sorts?: List[] }
export const FILTER_KINDS = ['one', 'many', 'toggle', 'text', 'number', 'date', 'range', 'words', 'tags'] as const;
/** The kinds that came with spec 1.2: nothing is chosen of one until the person does, so none has a `default`. */
export const NEWER_KINDS: readonly string[] = ['number', 'date', 'range', 'words', 'tags'];
/** What a range is of, and a number: how many, a year, a day. */
export const MEASURES = ['number', 'year', 'date'] as const;
export type Option = string | (Named & { id: string; hint?: string });
export interface TagGroup extends Named { id: string; options: Option[] }
export type Mode = 'all' | 'any';
export interface Filter extends Partial<Named> {
  id: string;
  kind: typeof FILTER_KINDS[number];
  on?: string[];
  options?: Option[];
  default?: Json;
  /** How it is drawn: a one-of as a row of buttons or a box to search, a many-of as that box. */
  look?: 'segments' | 'search';
  /** The most of its options on one line. */
  columns?: number;
  of?: typeof MEASURES[number];
  min?: number; max?: number;
  /** A tags filter's: its options by the kind of tag, whether one can be left out, and how several chosen (and left out) combine, its usual way first. */
  groups?: TagGroup[]; exclude?: true; match?: Mode[]; matchOut?: Mode[];
}
/** What a range filter's value is, and a tags filter's: each part only where it is chosen, `match` and `matchOut` only where not the filter's first. */
export interface Range<T = number | string> { from?: T; to?: T }
export interface Chosen { in?: string[]; out?: string[]; match?: Mode; matchOut?: Mode }
export interface Defaults {
  category?: Category;
  rating?: Rating;
  language?: Lang;
  original?: Lang;
  direction?: Direction;
  title?: Lang;
}
/** A word a source adds to one of the model's lists: the word its answers carry, and the name to show for it. */
export type Word = Named & { id: string };
/** The words a source adds. Ratings in order, mildest first: each ranks above every rating the app ships. */
export interface Words { category?: Word[]; rating?: Word[] }
export interface RefRule { shape?: string; of?: string; link?: string; reads?: string[]; short?: string }

export const UNLOCKS = ['all', 'adult', 'bought', 'original', 'archive', 'limits'] as const;
export interface Auth {
  kind: 'window' | 'cookies' | 'key';
  unlocks: typeof UNLOCKS[number][];
  page?: Address;
  cookies?: string[];
  asks?: string[];
  /** For a window: the names of the cookies on its domains that carry the sign-in, where the site names them. */
  holds?: string[];
  key?: { setting: string; header?: string; param?: string; format?: string; on: HostPattern[] };
  /** Where it unlocks `limits`: the pace, and the buckets, the library keeps to while the person is signed in. */
  pace?: Pace;
  buckets?: Bucket[];
}
export const SETTING_KINDS = ['toggle', 'one', 'many', 'text', 'secret', 'number'] as const;
export interface Setting extends Named {
  id: string;
  kind: typeof SETTING_KINDS[number];
  options?: (string | (Named & { id: string }))[];
  default?: Json;
  min?: number; max?: number;
}
export interface Continuity { pageKey?: string; moves?: boolean }

// ── The index of published packages ──

export interface Index { format: 1; spec: string; made: string; /** Where it serves selections (host.md, Selections). */ base?: string; packages: IndexEntry[] }
export interface IndexEntry {
  id: string;
  version: string;
  spec: string;
  name: string; names?: Record<Lang, string>;
  icon?: Address;
  kind: Manifest['kind'];
  adult: boolean;
  languages: Lang[];
  hosts: HostPattern[];
  needs: Need[];
  path: string;
  files: Record<string, string>;
}

/** The spec this code implements. A package of another major, or of a later minor, isn't run. */
export const SPEC = '1.2';
