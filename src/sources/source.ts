// source.ts — one source, as the app meets it. Every answer is checked against the model before it's handed
// on (L3.1); what the manifest can say needs no call; a list's answer is kept five minutes and a page list a
// while, so nothing is asked twice (L2.9); and a picture is fetched here where it's a plain address.
import { PRIORITY, type Budget, type Priority } from './budget.ts';
import { SourceError } from './errors.ts';
import { Gate, type GateHost, type Progress } from './gate.ts';
import { declaredHosts, httpsAddress } from './hosts.ts';
import { Kept } from './kept.ts';
import { wordsOf } from './manifest.ts';
import {
  fit, readAccount, readArchive, readCardList, readCards, readChapters, readDerived, readItem, readMoved, readPages, readRead, readThumbs, shortIdFault,
  type Finding, type ReadContext, type Reading,
} from './model.ts';
import { readPicture } from './pictures.ts';
import { Running, type RunningHost } from './running.ts';
import { linkOf, readAddress, shortOf } from './templates.ts';
import type { Address, CallName, Card, Chapter, Derived, How, Item, Json, Manifest, Moved, Page, Part, PictureAnswer, Read, Thumb } from './types.ts';
import type { Port } from './frame/wire.ts';

export interface SourceHost extends GateHost, RunningHost {
  /** What an answer's check noted and let pass: a field dropped, a word read as its list's general one. */
  finding?(source: string, call: CallName, finding: Finding): void;
}
export interface Ask {
  /** Where the call's requests stand in line. What the person just asked for, where left out. */
  priority?: Priority;
  /** Not answered from what was kept: the person asked for it again. */
  fresh?: boolean;
  /** Hears the part of a picture that has arrived, from 0 to 1. */
  progress?: Progress;
  /** What some of its settings stand at for this call, in place of what the person chose: the languages a series' chapters
   * are asked in (`languages`, S2.5), the quality its pages are (`quality`, S6.4). */
  settings?: Record<string, Json>;
}
/** How long a list's, a search's and a page list's answer is kept. */
export const KEEP = 5 * 60_000;
const PARTS = 1000;   // a chapter list of more parts than this isn't one

export class Source {
  readonly manifest: Manifest;
  /** The calls the source has. */
  readonly has: ReadonlySet<CallName>;
  private readonly running: Running;
  private readonly gate: Gate;
  private readonly budget: Budget;
  private readonly host: SourceHost;
  private readonly ctx: ReadContext;
  private readonly lists: Kept<Part<Card>>;
  private readonly pageLists: Kept<Page[]>;

  /** Opens a source over the port to its frame. */
  static async open(manifest: Manifest, port: Port, budget: Budget, host: SourceHost): Promise<Source> {
    const gate = new Gate(manifest, budget, host);
    const running = new Running(manifest, port, gate, host);
    return new Source(manifest, running, gate, budget, host, await running.ready);
  }
  private constructor(manifest: Manifest, running: Running, gate: Gate, budget: Budget, host: SourceHost, has: ReadonlySet<CallName>) {
    this.manifest = manifest;
    this.budget = budget;
    this.running = running;
    this.gate = gate;
    this.host = host;
    this.has = has;
    this.ctx = { hosts: declaredHosts(manifest.hosts), calls: { cover: has.has('cover'), page: has.has('page') }, words: wordsOf(manifest) };
    this.lists = new Kept(host.clock, 40);
    this.pageLists = new Kept(host.clock, 20);
  }
  close(): void { this.running.close(); }
  /** Whether it was closed, by the host or for a frame taken for hung: every call fails from then on. */
  get closed(): boolean { return this.running.closed; }
  /** The person started something again after a ban or a used-up allowance stopped the source (L2.7). */
  resume(): void { this.budget.resume(); }
  /**
   * The person signed in to the source's site or out of it: what was had through the session before is let go, so
   * nothing read signed in answers once signed out, or the other way round. The tokens its site pages earned, its
   * `h.cache`, and the lists and page lists it keeps.
   */
  forget(): void {
    this.gate.forget();
    this.running.forget();
    this.lists.clear();
    this.pageLists.clear();
  }

  // ── Lists ──

  /** The person asked for its lists again: none is answered from what was kept. */
  refresh(): void { this.lists.clear(); }

  list(kind: string, next: Json = null, how?: How, ask: Ask = {}): Promise<Part<Card>> {
    if (!this.manifest.lists.some((list) => (typeof list === 'string' ? list : list.id) === kind)) return Promise.reject(new SourceError('changed', `the manifest names no list "${kind}"`));
    return this.listed('list', [kind, next, ...(how ? [how as unknown as Json] : [])], ask);
  }
  search(query: string, next: Json = null, how?: How, ask: Ask = {}): Promise<Part<Card>> {
    return this.listed('search', [query, next, ...(how ? [how as unknown as Json] : [])], ask);
  }
  private async listed(call: 'list' | 'search', args: Json[], ask: Ask): Promise<Part<Card>> {
    const key = JSON.stringify([call, ...args]);
    const kept = ask.fresh ? undefined : this.lists.get(key);
    if (kept) return structuredClone(kept);
    const part = this.checked(call, readCards(await this.ask(call, args, ask), this.ctx, call));
    this.lists.set(key, part, KEEP);
    return structuredClone(part);
  }
  /** The cards again with what costs a request each, in the same order. Asked behind everything else (L5.6). */
  async detailsOf(cards: Card[], ask: Ask = {}): Promise<Card[]> {
    const filled = this.checked('detailsOf', readCardList(await this.ask('detailsOf', [cards], { priority: PRIORITY.extra, ...ask }), this.ctx));
    if (filled.length !== cards.length || filled.some((card, i) => card.ref !== cards[i]!.ref)) throw new SourceError('changed', 'detailsOf answers the same cards in the same order');
    return filled;
  }

  // ── Items ──

  async item(ref: string, kept?: Json, ask: Ask = {}): Promise<Item> {
    return this.checked('item', readItem(await this.ask('item', withKept([ref], kept), ask), this.ctx));
  }
  async chapters(ref: string, next: Json = null, kept?: Json, ask: Ask = {}): Promise<Part<Chapter>> {
    return this.checked('chapters', readChapters(await this.ask('chapters', withKept([ref, next], kept), ask), this.ctx));
  }
  /** A series' whole roster: the item's own where its answer lists them, else every part of the chapter list (S3.8). */
  async roster(item: Item, ask: Ask = {}): Promise<Chapter[]> {
    if (item.chapters || !this.has.has('chapters')) return item.chapters ?? [];
    const all: Chapter[] = [];
    const seen = new Set<string>();
    let next: Json = null;
    for (let parts = 0; parts < PARTS; parts++) {
      const part = await this.chapters(item.ref, next, item.extra, ask);
      all.push(...part.items);
      const cursor = JSON.stringify(part.next);
      if (part.next === null) return all;
      if (seen.has(cursor)) break;
      seen.add(cursor);
      next = part.next;
    }
    throw new SourceError('changed', 'the chapter list never ends');
  }

  // ── Pages and pictures ──

  async pages(ref: string, kept?: Json, ask: Ask = {}): Promise<Page[]> {
    const key = JSON.stringify([ref, ask.settings ?? null]);
    const had = ask.fresh ? undefined : this.pageLists.get(key);
    if (had) return had;
    const pages = this.checked('pages', readPages(await this.ask('pages', withKept([ref], kept), ask), this.ctx));
    this.pageLists.set(key, pages, KEEP);
    return pages;
  }
  /** A page's picture: the source's own `page()` where it has one, else the address fetched as it is. */
  pagePicture(page: Page, ask: Ask = {}): Promise<PictureAnswer> { return this.picture('page', page.picture, ask); }
  /** A cover's or a thumbnail's picture, the same way by `cover()`. */
  coverPicture(picture: Json, ask: Ask = {}): Promise<PictureAnswer> { return this.picture('cover', picture, ask); }
  private async picture(call: 'page' | 'cover', picture: Json, ask: Ask): Promise<PictureAnswer> {
    if (!this.has.has(call)) return this.gate.picture(picture as Address, ask.progress ? { progress: ask.progress } : {}, ask.priority ?? PRIORITY.asked);
    const given = await this.ask(call, [picture], ask) as Partial<PictureAnswer> | null;
    if (!(given?.bytes instanceof ArrayBuffer)) throw new SourceError('changed', `${call} answers a picture`);
    // Its type and size are read from its bytes here, whatever the source says of them (L4.1).
    return readPicture(given.bytes, isRecord(given.headers) ? given.headers : {}, typeof given.took === 'number' ? given.took : 0);
  }
  async thumbs(ref: string, next: Json = null, kept?: Json, ask: Ask = {}): Promise<Part<Thumb>> {
    return this.checked('thumbs', readThumbs(await this.ask('thumbs', withKept([ref, next], kept), ask), this.ctx));
  }
  async archive(ref: string, kept?: Json, ask: Ask = {}): Promise<{ url: Address }> {
    return this.checked('archive', readArchive(await this.ask('archive', withKept([ref], kept), ask), this.ctx));
  }
  /** The file `archive` answered, whole. */
  archiveFile(url: Address, o: { progress?: Progress; signal?: AbortSignal }, ask: Ask = {}): Promise<ArrayBuffer> {
    return this.gate.file(url, o, ask.priority ?? PRIORITY.asked);
  }
  /** Who is signed in, or null. */
  async account(ask: Ask = {}): Promise<{ name: string } | null> {
    const who = this.checked('account', readAccount(await this.ask('account', [], ask)));
    return 'none' in who ? null : who;
  }

  // ── What needs no request ──

  /** The item again from what a gallery kept, with no request (L6.4). */
  async derive(kept: Json): Promise<Derived | null> {
    const derived = this.checked('derive', readDerived(await this.ask('derive', [kept], {}), this.ctx));
    return 'none' in derived ? null : derived;
  }
  /** The address of a ref's own page: the manifest's template, or the source's `link`. */
  async link(ref: string, kept?: Json, of: 'item' | 'chapter' = 'item'): Promise<Address | null> {
    const rule = this.manifest.refs[of];
    const templated = rule ? linkOf(this.manifest, rule, ref, kept) : null;
    if (templated || !this.has.has('link')) return templated;
    const given = await this.ask('link', withKept([ref], kept), {});
    if (given === null) return null;
    if (!httpsAddress(given)) throw new SourceError('changed', 'link answers an https address, or null');
    return given as Address;
  }
  /** What an address a person pasted is: an item's ref, and a chapter's where it's a chapter's. */
  async reads(address: Address): Promise<Read | null> {
    const templated = readAddress(this.manifest, address);
    if (templated || !this.has.has('reads')) return templated;
    const read = this.checked('reads', readRead(await this.ask('reads', [address], {})));
    return 'none' in read ? null : read;
  }
  async shortId(ref: string, of: 'item' | 'chapter' = 'item'): Promise<string> {
    const rule = this.manifest.refs[of] ?? this.manifest.refs.item;
    const short = this.has.has('shortId') ? await this.ask('shortId', [ref], {}) : shortOf(rule, ref);
    if (typeof short !== 'string' || shortIdFault(short)) throw new SourceError('changed', `a short id ${shortIdFault(String(short))}`);
    return short;
  }
  /**
   * Where a gallery kept under an older ref lives now: today's ref, or the series it is in and what finds it in that
   * series' chapter list (model.ts `matchMoved`). Null where it didn't move.
   */
  async moved(ref: string, kept: Json): Promise<Moved | null> {
    if (!this.has.has('moved')) return null;
    const to = this.checked('moved', readMoved(await this.ask('moved', [ref, kept], {})));
    return typeof to === 'object' && 'none' in to ? null : to;
  }

  private ask(call: CallName, args: unknown[], ask: Ask): Promise<unknown> {
    return this.running.call(call, args, ask.priority ?? PRIORITY.asked, ask.progress, ask.settings);
  }
  private checked<T>(call: CallName, reading: Reading<T>): T {
    if (this.host.finding) for (const finding of reading.findings) this.host.finding(this.manifest.id, call, finding);
    return fit(reading);
  }
}

const withKept = (args: Json[], kept: Json | undefined): Json[] => (kept === undefined ? args : [...args, kept]);
const isRecord = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null && Object.values(value).every((v) => typeof v === 'string');
