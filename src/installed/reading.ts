// reading.ts — an installed source's galleries read, in the runner page (./runner.ts): what a call on an item is handed
// back of what the source kept (`kept`: calls.md), and the pages around where the reader is, fetched by the queue's
// read-ahead (src/sources/queue.ts, L5.2) and stored in the app's library.
//
// `kept` for a ref: its `extra` as an answer gave it lately (a list's or a search's card, an item, a chapter of its
// roster), remembered for as long as a list's answer is kept; else what the library's gallery of it keeps
// (`sourceMetadata`, where a gallery of a source keeps the source's own data, today's galleries included: S9.5).
//
// The page reading only says where it is: read(source, gallery, page) as the reader moves, leave(source, gallery) as
// it goes. A newer place takes over from an older one, whichever page said it. A page is stored under the key the
// source's template makes (L6.3; package.md, Continuity), so the pages a gallery has, whoever stored them, are found
// by number and skipped; its picture as served (L4.5), announced to every page (PAGE_STORED) as any page arriving is.
// Downloading (a series' roster, a job's report) is the next step's: nothing here starts one.
import { SourceError } from '../sources/errors.ts';
import { Kept } from '../sources/kept.ts';
import { Queue, type Unit } from '../sources/queue.ts';
import { KEEP } from '../sources/source.ts';
import type { Card, Chapter, Item, Json } from '../sources/types.ts';
import type { Installed } from './host.ts';

/** The app's library, as the runner page has it (app/js/api.js). */
export interface Library {
  galleries: { findSource(refs: string[], source: string): Promise<{ ref: string; gid: string | number }[]> };
  meta: { get(gid: string): Promise<Record<string, unknown> | null | undefined> };
  pages: {
    list(gid: string): Promise<{ pageNum: number }[]>;
    put(gid: string, n: number, image: Blob, o: { key: string; mediaId: string; existing: true }): Promise<unknown>;
  };
}
/** Tells every page of the app (app/js/platform.js jobs.signal). */
export type Signal = (event: { type: 'PAGE_STORED'; galleryId: string; pageNum: number; url: string }) => void;

/** What the runner knows of a ref: its `extra`, handed back as `kept`; whether it is a chapter's; a chapter's lock. */
export interface Known { kept?: Json; chapter?: true; locked?: true }
/** Refs remembered at most. */
const MOST = 5000;
const keyOf = (source: string, ref: string) => `${source}\n${ref}`;
// What a gallery keeps of its ref: the source's own data, and whether it is a chapter of a series.
const keptBy = (meta: Record<string, unknown>): Known => ({
  ...(meta.sourceMetadata !== undefined ? { kept: meta.sourceMetadata as Json } : {}), ...(meta.seriesSourceId != null ? { chapter: true } : {}),
});
const later = () => Promise.reject(new SourceError('unavailable', 'downloading isn\'t hosted here yet'));

export class Reading {
  readonly installed: Installed;
  private readonly library: Library;
  private readonly said: Kept<Known>;
  private readonly queue: Queue;
  // Each place told, numbered, so one that took longer to look up doesn't take over from a newer one; and the last.
  private told = 0;
  private at: { source: string; gallery: string } | null = null;

  constructor(o: { installed: Installed; library: Library; signal: Signal }) {
    this.installed = o.installed;
    this.library = o.library;
    this.said = new Kept(o.installed.clock, MOST);
    const { library, signal } = o;
    this.queue = new Queue({
      clock: o.installed.clock,
      source: (id) => o.installed.use(id, async (source) => source),
      store: {
        stored: async (gallery) => new Set((await library.pages.list(gallery)).map((p) => p.pageNum)),
        async store(gallery, n, key, picture) {
          await library.pages.put(gallery, n, new Blob([picture.bytes], { type: picture.type }), { key, mediaId: gallery, existing: true });
          signal({ type: 'PAGE_STORED', galleryId: gallery, pageNum: n, url: key });
        },
      },
      series: { write: later, counted: later, exists: later },
      report: () => { throw new SourceError('unavailable', 'downloading isn\'t hosted here yet'); },
    });
  }

  /** What a list's or a search's cards kept, remembered. */
  cards(source: string, cards: Card[]): void {
    for (const card of cards) if (card.extra !== undefined) this.said.set(keyOf(source, card.ref), { kept: card.extra }, KEEP);
  }
  /** What an item and its roster's chapters kept, remembered, with each chapter's lock. */
  item(source: string, item: Item, chapters: Chapter[]): void {
    if (item.extra !== undefined) this.said.set(keyOf(source, item.ref), { kept: item.extra }, KEEP);
    for (const c of chapters) {
      this.said.set(keyOf(source, c.ref), { ...(c.extra !== undefined ? { kept: c.extra } : {}), chapter: true, ...(c.lock ? { locked: true } : {}) }, KEEP);
    }
  }
  /** What the runner knows of `ref`: from an answer lately, else from the library's gallery of it (nothing where the
   * library can't be read: a call goes on without it). */
  async known(source: string, ref: string): Promise<Known> {
    const said = this.said.get(keyOf(source, ref));
    if (said) return said;
    const meta = await this.library.galleries.findSource([ref], source)
      .then(([found]) => (found ? this.library.meta.get(String(found.gid)) : null)).catch(() => null);
    return meta ? keptBy(meta) : {};
  }

  /** Gallery `gallery` of `source` read at page `page`: the pages around it fetched and stored, from now on. */
  async read(source: string, gallery: string, page: number): Promise<null> {
    const mine = ++this.told;
    const meta = await this.library.meta.get(gallery);
    if (!meta || meta.source !== source || meta.sourceId == null) throw new SourceError('not-found', `no gallery ${gallery} of ${source}`);
    const ref = String(meta.sourceId);
    const { manifest } = await this.installed.find(source);
    const known = this.said.get(keyOf(source, ref)) ?? keptBy(meta);
    if (mine !== this.told) return null;
    const unit: Unit = { gallery, ref, of: known.chapter || manifest.kind === 'series' ? 'chapter' : 'item',
      ...(known.kept !== undefined ? { kept: known.kept } : {}), ...(known.locked ? { locked: true } : {}) };
    this.at = { source, gallery };
    void this.installed.use(source, () => this.queue.readAhead(source, unit, page)).catch(() => {});
    return null;
  }
  /** The reader left gallery `gallery`: where it was the last place told, nothing more is fetched for it. */
  leave(source: string, gallery: string): null {
    if (this.at?.source !== source || this.at.gallery !== gallery) return null;
    this.at = null;
    this.told++;
    this.queue.stopReading();
    return null;
  }
}
