// An item's Download, from its view (./item.tsx) and from a grid card's quick action (./parts.tsx, asked at once:
// downloadFromCard). A single work's
// gallery is the library's (or made as Read makes it: @lib/browse-read.js open) and its download job started
// (services.js CACHE_ALL_PAGES). A series' is asked as the overview's asks (askSeriesDownload: which of its chapters not
// locked, from the next one the library lacks to all it lacks), over them which of its versions, the one its view shows
// picked, one not loaded yet loaded as it is picked; named as the library's series questions name a series (its cover,
// its title, its chapters' count). Those picked are made the library's, joined in its series, and downloaded
// (@lib/browse-series.js download).
import type { QueryClient } from '@tanstack/react-query';
import { open } from '@lib/browse-read.js';
import { download } from '@lib/browse-series.js';
import { formatCount } from '@lib/format.js';
import { alertNotice, askDownload, askSeriesDownload, rpc, t, type How, type Series, type Step } from '@/lib/gallery-actions';
import { versionLabel, type Version } from '@/lib/versions';
import { heldCover } from './covers';
import { chosenVersion, heldOf, itemQuery, lacks, loadLanguage, sources, versionOf, type Chapter, type Item } from './data';

export const opener = open as unknown as (source: string, item: Item, chapter?: Chapter, given?: { cover: Promise<Blob | null> | null }) => Promise<string>;
const downloader = download as unknown as (source: string, item: Item, chapters: Chapter[], quality?: string, from?: Map<string, number>) => Promise<number>;
/** One chapter's download started. */
export const startChapter = (source: string, item: Item, chapter: Chapter, how: How) => downloader(source, item, [chapter], how.quality);
/** What a series' question picked: chapters of `item`, each from a page on where only the rest of it is wanted. */
export type Picked = { item: Item; steps: Step<Chapter>[]; how: How };
export const startPicked = (source: string, { item, steps, how }: Picked) =>
  downloader(source, item, steps.map((s) => s.chapter), how.quality, new Map(steps.flatMap((s) => (s.from ? [[s.chapter.ref, s.from] as const] : []))));

// (Of the version `choice` shows of it, as its view does: none, its first.)
const unlocked = (item: Item, choice: string | null) => versionOf(item, choice).members.filter((c) => !c.locked);
// A series named as the library's series questions name one (gallery-actions.ts seriesDetail): its title, then its
// chapters' count where it is known.
export const seriesLines = (title: string, chapters?: number): string[] => (chapters ? [title, t('dlg.detail_chapters', { n: formatCount(chapters) })] : [title]);
// Series `item` as its question takes it, in the version `choice` shows, named `title`.
async function seriesOf(source: string, item: Item, choice: string | null, title: string): Promise<Series<Chapter>> {
  const { versions, shown } = versionOf(item, choice), open = unlocked(item, choice), held = await heldOf(source, open.map((c) => c.ref));
  return { chapters: open.map((c) => ({ chapter: c, title: c.title, gid: held.get(c.ref)?.gid ?? null, lacks: lacks(held, c.ref) })), detail: seriesLines(title, open.length), versions, version: shown?.key };
}

/** The version `v` of `item` with its chapters, asked of the source where they aren't yet, by its key. What fails is said, then thrown. */
export async function loadVersion(client: QueryClient, source: string, item: Item, v: Version): Promise<{ item: Item; key: string }> {
  if (!v.empty) return { item, key: v.key };
  const now = await loadLanguage(client, source, item.ref, v.language).catch((err: unknown) => { console.error(err); return undefined; });
  const of = now && versionOf(now).versions.find((x) => !x.empty && x.language === v.language);
  if (of) return { item: now, key: of.key };
  await alertNotice({ title: t('ver.fail_title'), body: t('ver.fail_body'), detail: versionLabel(t, v), tone: 'error' });
  throw new Error(`no version "${v.key}"`);
}

// A series' Download asked, named `title` beside its `cover` (as shown; '' for none), in the version `choice` shows. `item`
// may still be coming: the question shows at once with its `chapters` (their count, where it is known), what there is to pick
// once it comes (`unsure`: what is read may be no series: nothing drawn meanwhile; askSeriesDownload).
export async function askSeries(client: QueryClient, source: string, item: Item | Promise<Item>, { title, cover, choice = null, chapters, unsure = false }: { title: string; cover: string; choice?: string | null; chapters?: number; unsure?: boolean }): Promise<Picked | null> {
  let its: Item;
  const come = async (now: Item | Promise<Item>, key: string | null) => { its = await now; return seriesOf(source, its, key, title); };
  const series = come(item, choice);
  const picked = await askSeriesDownload({ source, series: item instanceof Promise ? series : await series, detail: seriesLines(title, chapters), cover, unsure,
    versioned: !unsure && !!sources().find((s) => s.id === source)?.languages,
    load: async (key) => { const to = await loadVersion(client, source, its, versionOf(its, key).versions.find((v) => v.key === key)!); return come(to.item, to.key); } });
  return picked && { item: its!, steps: picked.steps, how: picked.how };
}

// A single work's download asked (its quality) and started, its gallery the library's (or made as Read makes it): its
// gallery's id, or none where it wasn't to be.
async function downloadWork(source: string, item: Item, cover: string, working: () => void) {
  const own = (await heldOf(source, [item.ref])).get(item.ref), held = own?.gid;
  const how = await askDownload({ source, gid: held, about: { detail: seriesLines(item.title), cover }, translated: own?.translated });
  if (!how) return [];
  working();
  const gid = held ?? await opener(source, item, undefined, { cover: heldCover(source, item.cover) });
  await rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source, ...how });
  return [gid];
}
// What a card took for a series turned out a single work, read while its question showed (which it closes).
class NoSeries extends Error { constructor(readonly item: Item) { super('no series'); } }

// A grid card's Download: as its view's Download does, the item read by its view's own query (so the view then opens
// on it). A single work read before is downloaded at once, and so is one its card says is one (`pages` and no
// `chapters`, from its details), once read. Anything else is asked at once, its choices filled in as its chapters and
// the library's holding of them are read: a series the card says is one (`chapters`: its count) drawn as it will stand
// meanwhile; one it says nothing of, none drawn, and if it is read as a single work the question closes and its
// download starts. `title` and `cover`: as the card shows them. `working`: told as what was asked for starts (after
// the question). Resolves the galleries whose downloads it started (none, where nothing was picked); rejects with
// what failed.
export async function downloadFromCard(client: QueryClient, source: string, ref: string, { title, cover, chapters, pages }: { title: string; cover: string; chapters?: number; pages?: number },
  working: () => void): Promise<string[]> {
  const query = itemQuery(client, source, ref);
  const reading = client.fetchQuery(query);
  const read = client.getQueryData<Item>(query.queryKey) ?? (pages && !chapters ? (working(), await reading) : null);
  if (read && !read.chapters) return downloadWork(source, read, cover, working);
  const asked = reading.then((item) => { if (!item.chapters) throw new NoSeries(item); return item; });
  // (Its failure, known by the time the question it closes is answered; a question cancelled first leaves it unsaid.)
  const failure: { of?: { error: unknown } } = {};
  asked.catch((error: unknown) => { failure.of = { error }; });
  const choice = chosenVersion(client, source, read?.ref ?? ref);
  const picked = await askSeries(client, source, asked, { title, cover, choice, chapters: read ? unlocked(read, choice).length : chapters, unsure: !read && !chapters });
  if (failure.of?.error instanceof NoSeries) return downloadWork(source, failure.of.error.item, cover, working);
  if (failure.of) throw failure.of.error;
  if (!picked) return [];
  // (Read as its question showed, which had no quality yet: asked now.)
  const how = picked.how.quality || read || chapters ? picked.how : await askDownload({ source, about: { detail: seriesLines(title), cover } });
  if (!how) return [];
  working();
  await startPicked(source, { ...picked, how });
  return [...(await heldOf(source, picked.steps.map((s) => s.chapter.ref))).values()].map((h) => h.gid);
}
