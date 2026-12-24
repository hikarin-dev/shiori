// An item's Download, from its view (./item.tsx) and from a grid card's quick action (./parts.tsx, asked at once:
// downloadFromCard). A single work's
// gallery is the library's (or made as Read makes it: @lib/browse-read.js open) and its download job started
// (services.js CACHE_ALL_PAGES). A series' is asked as the overview's asks (askSeriesDownload: the first of its
// chapters not locked that the library lacks (First chapter; Next chapter where those before it are saved), its
// latest, or all it lacks), named as the library's series questions name a series (its cover, its title, its
// chapters' count); they are made the library's, joined in its series, and downloaded (@lib/browse-series.js download).
import type { QueryClient } from '@tanstack/react-query';
import { open } from '@lib/browse-read.js';
import { download } from '@lib/browse-series.js';
import { formatCount } from '@lib/format.js';
import { askDownload, askSeriesDownload, rpc, t, type How } from '@/lib/gallery-actions';
import { heldCover } from './covers';
import { heldOf, itemQuery, lacks, versionOf, type Chapter, type Held, type Item } from './data';

export const opener = open as unknown as (source: string, item: Item, chapter?: Chapter, given?: { cover: Promise<Blob | null> | null }) => Promise<string>;
export const downloader = download as unknown as (source: string, item: Item, chapters?: Chapter[], quality?: string) => Promise<number>;

type Asked = { item: Item; held: Map<string, Held> | undefined; choice?: string | null };
// (Of the version `choice` shows of it, as its view does: none, its first.)
export const unlocked = (item: Item, choice: string | null = null) => versionOf(item, choice).members.filter((c) => !c.locked);
// What a series' question offers, of the version shown: the first chapter the library lacks, the latest, and how many it lacks.
function plan({ item, held, choice }: Asked) {
  const open = unlocked(item, choice), lacking = open.filter((c) => lacks(held, c.ref));
  const first = lacking[0], latest = open[open.length - 1];
  return { first, latest, counts: { first: !!first, next: !!first && first !== open[0], latest: !!latest && lacks(held, latest.ref), all: lacking.length } };
}
// A series named as the library's series questions name one (gallery-actions.ts seriesDetail): its title, then its
// chapters' count where it is known.
export const seriesLines = (title: string, chapters?: number) => (chapters ? [title, t('dlg.detail_chapters', { n: formatCount(chapters) })] : [title]);

// A series' Download asked, its `cover` (as shown; '' for none) beside its `lines`. `asked` may still be coming (its
// chapters being read): the question shows at once, its choices once it comes (`unsure`: what is read may be no series:
// none drawn meanwhile; askSeriesDownload). Resolves 'all' or the one chapter picked, and how it is to be
// done (its quality), or null.
export async function askSeries(source: string, asked: Asked | Promise<Asked>, lines: string[], cover: string, unsure = false): Promise<{ which: 'all' | Chapter; how: How } | null> {
  const planned = asked instanceof Promise ? asked.then(plan) : plan(asked);
  const picked = await askSeriesDownload({ source, counts: planned instanceof Promise ? planned.then((p) => p.counts) : planned.counts, detail: lines, cover, unsure });
  if (!picked) return null;
  const { first, latest } = await planned;
  return { which: picked.which === 'all' ? 'all' : picked.which === 'first' ? first! : latest!, how: picked.how };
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
  const asked = reading.then(async (item) => {
    if (!item.chapters) throw new NoSeries(item);
    return { item, held: await heldOf(source, unlocked(item).map((c) => c.ref)) };
  });
  // (Its failure, known by the time the question it closes is answered; a question cancelled first leaves it unsaid.)
  const failure: { of?: { error: unknown } } = {};
  asked.catch((error: unknown) => { failure.of = { error }; });
  const picked = await askSeries(source, asked, seriesLines(title, read ? unlocked(read).length : chapters), cover, !read && !chapters);
  if (failure.of?.error instanceof NoSeries) return downloadWork(source, failure.of.error.item, cover, working);
  if (failure.of) throw failure.of.error;
  if (!picked) return [];
  // (Read as its question showed, which had no quality yet: asked now.)
  const how = picked.how.quality || read || chapters ? picked.how : await askDownload({ source, about: { detail: seriesLines(title), cover } });
  if (!how) return [];
  working();
  const { item } = await asked;
  const wanted = picked.which === 'all' ? unlocked(item) : [picked.which];
  await downloader(source, item, wanted, how.quality);
  const refs = wanted.map((c) => c.ref);
  return [...(await heldOf(source, refs)).values()].map((h) => h.gid);
}
