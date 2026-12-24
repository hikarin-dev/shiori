// The front page's Recently read row: what was read from a source and not kept (api.temporary.list, last read
// first), each a front row's card (no frame, the cover alone: browse.css .browse-tile) with the library's cover for
// it, its title, when it expires, and under it Add to library (the gallery made the library's as it is, with the pages
// it has and no download: api.galleries.keep; it leaves the row, and a chapter joins its series, made whole with every
// chapter the source lists: @lib/browse-series.js join) and a remove button (the library card's delete, asked first as there). Absent when there
// is none. The page reads the library again whenever it changes (useLibraryChanges): a temporary gallery made, kept,
// removed or swept changes the row, and a chapter kept changes its mark in an item's view.
import { useContext, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import * as api from '@lib/api.js';
import * as platform from '@lib/platform.js';
import { getLang } from '@lib/i18n.js';
import { pickTitle } from '@lib/titles.js';
import { Button } from '@/components/ui/button';
import { fitComing, fitNow } from '@/lib/cover-fit';
import { ratedSafe } from '@/lib/card-view';
import { coverTier } from '@/lib/covers';
import { askDelete, galleryDetail, rpc, type ShownGallery } from '@/lib/gallery-actions';
import type { Translate } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { Shown } from './covers';
import { CoverFrame, SafeWords } from './parts';

type Temporary = ShownGallery & { expiresAt: number };
const library = api as unknown as {
  temporary: { list(): Promise<Temporary[]> };
  galleries: { keep(gid: string): Promise<unknown> };
  events: { watch(cb: (gid: string) => void): () => void };
};

// The page's reads of the library (the Recently read row, an item's marks), read again when the library changes.
export function useLibraryChanges() {
  const client = useQueryClient();
  useEffect(() => library.events.watch(() => {
    client.invalidateQueries({ queryKey: ['browse', 'recent'] });
    client.invalidateQueries({ queryKey: ['browse', 'held'] });
  }), [client]);
}

// When a temporary gallery expires, in short words: minutes within the hour, hours within two days, else days.
const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
export function expiresIn(t: Translate, at: number, now = Date.now()) {
  const left = Math.max(0, at - now);
  if (left < HOUR) return t('browse.expires_min', { n: Math.max(1, Math.ceil(left / MINUTE)) });
  if (left < 2 * DAY) return t('browse.expires_h', { n: Math.round(left / HOUR) });
  return t('browse.expires_d', { n: Math.round(left / DAY) });
}

// A gallery's cover as the library's cover service makes it (GET_COVER, answered by COVER_READY for 'browse'),
// once it can be shown as it will stay (src/lib/cover-fit.ts).
function useLibraryCover(gid: string): Shown | null {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    let live = true;
    const off = platform.onControl((msg: { type?: string; requester?: string; galleryId?: unknown; coverDataUrl?: string }) => {
      const src = msg?.coverDataUrl;
      if (msg?.type !== 'COVER_READY' || msg.requester !== 'browse' || String(msg.galleryId) !== gid || !src) return;
      const now = fitNow(src);
      if (now) setShown({ src, fit: now });
      else fitComing(src).then((fit) => { if (live) setShown({ src, fit }); });
    });
    platform.rpc({ type: 'GET_COVER', galleryId: gid, thumbWidth: coverTier(window), preferSeries: false, requester: 'browse', requestId: gid });
    return () => { live = false; off(); };
  }, [gid]);
  return shown;
}

function RecentCard({ t, gallery }: { t: Translate; gallery: Temporary }) {
  const shown = useLibraryCover(String(gallery.id));
  const title = pickTitle(gallery as never, getLang()) || `#${gallery.id}`;
  const href = `reader?g=${encodeURIComponent(String(gallery.id))}`;
  // Safe Mode (./parts.tsx SafeWords): its title in the scrambler's words, its cover blurred unless rated safe or
  // suggestive, and none in the question about it while it is.
  const scrambler = useContext(SafeWords);
  const sfw = ratedSafe(gallery);
  const [adding, setAdding] = useState(false);
  const remove = async () => {
    if (!(await askDelete(gallery, { detail: galleryDetail(gallery, title), cover: scrambler && !sfw ? '' : shown?.src ?? '' }))) return;
    await rpc({ type: 'DELETE_GALLERY', galleryId: gallery.id }).catch(() => {});
  };
  const add = async () => {
    setAdding(true);
    await library.galleries.keep(String(gallery.id)).catch(() => setAdding(false));
  };
  return (
    <div className="browse-run-cell">
      <div className={cn('browse-card browse-tile', sfw && 'card-sfw')} data-gid={gallery.id}>
        <a href={href} className="block no-underline" draggable={false} tabIndex={-1} aria-hidden="true"><CoverFrame shown={shown} /></a>
        <span className="flex flex-col">
          <a href={href} className="card-title no-underline" draggable={false}>{scrambler?.words(String(gallery.id), title, '', []).title ?? title}</a>
          <span className="card-meta browse-expires">{expiresIn(t, gallery.expiresAt)}</span>
          <span className="browse-recent-foot">
            <Button variant="ghost" tone="primary" rest="tone" size="icon" coarse="40" className="browse-add" aria-label={t('browse.add_to_library')}
              data-tip={t('browse.add_to_library')} disabled={adding} onClick={add}>
              <Plus />
            </Button>
            <Button variant="ghost" size="icon" coarse="40" className="browse-remove" aria-label={t('browse.remove')} data-tip={t('browse.remove')} onClick={remove}>
              <X />
            </Button>
          </span>
        </span>
      </div>
    </div>
  );
}

// The temporary galleries, read once the sweep asked for as the page opened has run (`swept`).
export const useRecent = (swept: Promise<unknown>) =>
  useQuery({ queryKey: ['browse', 'recent'], queryFn: () => swept.then(() => library.temporary.list()), staleTime: 0 });

export function RecentRow({ t, list }: { t: Translate; list: Temporary[] }) {
  if (!list.length) return null;
  return (
    <section className="browse-row" data-row="recent" aria-label={t('browse.recent')}>
      <div className="browse-row-head"><h2 className="browse-row-title">{t('browse.recent')}</h2></div>
      <div className="browse-run">{list.map((g) => <RecentCard key={g.id} t={t} gallery={g} />)}</div>
    </section>
  );
}
