// An item of a source (browse?source=…&item=…), as the engine's item() gives it: its cover, title, the
// source's name, its tags, and its chapters in the source's order, a locked one marked. A single work (no
// chapters) shows the same less the list, with Read and Download. Laid out as the overview's hero (./browse.css).
//
// A chapter's row (a single work's Read) opens it in the reader: the gallery the library has for it, or one made
// temporary for it (@lib/browse-read.js open: a request or two to the source), the row showing it is busy meanwhile
// and the engine's line if it fails. A single work's Download starts the app's own download job for that gallery
// (services.js CACHE_ALL_PAGES), made first as Read makes it; it is the library's from then on. A chapter the library
// holds as its own is marked In library (the library's lookup, @lib/api.js galleries.findSource), and opens the
// library's copy. A locked chapter is not pressable.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Download, Lock } from 'lucide-react';
import { open } from '@lib/browse-read.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { Tag } from '@/components/ui/tag';
import { Eyebrow } from '@/components/ui/text';
import { rpc } from '@/lib/gallery-actions';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { formatCount } from '@lib/format.js';
import { failureLine, sourceName, useHeld, useItem, type Chapter, type Held, type Item } from './data';
import { Back, CoverBox, Failure } from './parts';

type Opening = { ref: string | null; what?: 'read' | 'download'; failed: { ref: string; error: unknown } | null };
const opener = open as unknown as (source: string, item: Item & { ref: string }, chapter?: Chapter) => Promise<string>;

// Opening a chapter (or the work itself: its own ref) in the reader, or downloading the work, one at a time.
function useOpen(source: string, item: (Item & { ref: string }) | undefined, held: Map<string, Held> | undefined) {
  const navigate = useNavigate();
  const [state, setState] = useState<Opening>({ ref: null, failed: null });
  const act = (what: 'read' | 'download') => async (ref: string, chapter?: Chapter) => {
    if (!item || state.ref != null) return;
    setState({ ref, what, failed: null });
    try {
      const gid = held?.get(ref)?.gid ?? await opener(source, item, chapter);
      if (what === 'read') goTo(navigate, `reader?g=${encodeURIComponent(gid)}`);
      else await rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source });
    } catch (error) {
      setState({ ref: null, failed: { ref, error } });
      return;
    }
    setState({ ref: null, failed: null });
  };
  return { ...state, read: act('read'), download: act('download') };
}

function InLibrary({ t }: { t: Translate }) {
  return <Badge variant="quiet" size="xs" className="browse-held">{t('browse.in_library')}</Badge>;
}

function ChapterRow({ t, chapter, held, busy, failed, onRead }: {
  t: Translate; chapter: Chapter; held?: Held; busy: boolean; failed: unknown; onRead: () => void;
}) {
  const owned = !!held && !held.temp;
  const words = <span className="min-w-0 flex-1 truncate text-13 leading-[1.25]">{chapter.title}</span>;
  if (chapter.locked) {
    return (
      <li data-ref={chapter.ref} data-locked="">
        <Card variant="row" className="flex min-h-[38px] items-center gap-[10px] px-[12px] py-[8px] text-muted-dim">
          {words}
          <Lock className="size-[14px] shrink-0" role="img" aria-label={t('browse.locked')} data-tip={t('browse.locked')} />
        </Card>
      </li>
    );
  }
  return (
    <li data-ref={chapter.ref} data-held={owned ? '' : undefined}>
      <Card variant="row" hover>
        <button type="button" className="browse-chapter flex min-h-[38px] w-full items-center pointer-coarse:min-h-[44px] gap-[10px] px-[12px] py-[8px]"
          disabled={busy} aria-busy={busy || undefined} onClick={onRead}>
          {words}
          {failed != null && <span className="browse-failure shrink-0 text-12 text-muted-foreground" role="status">{failureLine(t, failed)}</span>}
          {owned && <InLibrary t={t} />}
          {busy && <Spinner size="sm" className="shrink-0" />}
        </button>
      </Card>
    </li>
  );
}

export function ItemView({ t, source, itemRef }: { t: Translate; source: string; itemRef: string }) {
  const { data, error, refetch } = useItem(source, itemRef);
  const item = data && { ...data, ref: itemRef };
  const refs = item ? (item.chapters ? item.chapters.filter((c) => !c.locked).map((c) => c.ref) : [itemRef]) : null;
  const { data: held } = useHeld(source, refs);
  const opening = useOpen(source, item, held);
  const failedOf = (ref: string) => (opening.failed?.ref === ref ? opening.failed.error : null);
  return (
    <div className="browse-item" data-item={itemRef}>
      <Back t={t} />
      <section className="browse-hero">
        <div className="browse-cover"><CoverBox source={source} value={item?.cover} wanted /></div>
        <div className="browse-info">
          {error ? <Failure t={t} error={error} onRetry={() => refetch()} />
            : item && (
              <>
                <h1 className="m-0 text-20 leading-[1.2] font-bold [overflow-wrap:anywhere] text-foreground">{item.title}</h1>
                <div className="text-12 text-muted-foreground">{sourceName(source)}</div>
                {!!item.tags?.length && (
                  <div className="flex flex-wrap gap-[5px]">{item.tags.map((tag) => <Tag key={tag} size="md">{tag}</Tag>)}</div>
                )}
                {!item.chapters && (
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <Button id="browseRead" variant="solid" size="md" coarse="44" disabled={opening.ref != null} aria-busy={opening.what === 'read' || undefined}
                      onClick={() => opening.read(itemRef)}>
                      {t('browse.read')}
                      {opening.what === 'read' && <Spinner size="sm" />}
                    </Button>
                    <Button id="browseDownload" variant="secondary" size="md" coarse="44" disabled={opening.ref != null} aria-busy={opening.what === 'download' || undefined}
                      onClick={() => opening.download(itemRef)}>
                      <Download />
                      {t('browse.download')}
                      {opening.what === 'download' && <Spinner size="sm" />}
                    </Button>
                    {held?.get(itemRef) && !held.get(itemRef)!.temp && <InLibrary t={t} />}
                    {failedOf(itemRef) != null && <span className="browse-failure text-12 text-muted-foreground" role="status">{failureLine(t, failedOf(itemRef))}</span>}
                  </div>
                )}
              </>
            )}
        </div>
      </section>
      {item?.chapters && (
        <>
          <Eyebrow as="h2" size="md" className="m-0 mb-[12px] flex items-baseline gap-[8px]">
            {t('browse.chapters')}
            <span className="font-normal tracking-normal text-muted-dim tabular-nums">{formatCount(item.chapters.length)}</span>
          </Eyebrow>
          <ol className="m-0 flex list-none flex-col gap-[6px] p-0">
            {item.chapters.map((c, i) => (
              <ChapterRow key={`${i}:${c.ref}`} t={t} chapter={c} held={held?.get(c.ref)} busy={opening.ref === c.ref} failed={failedOf(c.ref)}
                onRead={() => opening.read(c.ref, c)} />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
