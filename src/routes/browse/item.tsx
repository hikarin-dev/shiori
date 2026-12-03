// An item of a source (browse?source=…&item=…), as the engine's item() gives it: its cover, title, the
// source's name, its tags, and its chapters in the source's order, a locked one marked. A single work (no
// chapters) shows the same less the list. Laid out as the overview's hero (./browse.css).
//
// Nothing here is pressable yet: a chapter's row only shows it (step 5 makes the row open the reader, by
// giving the row's element its action and the Card its hover).
import { Lock } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { Eyebrow } from '@/components/ui/text';
import type { Translate } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { formatCount } from '@lib/format.js';
import { sourceName, useItem, type Chapter } from './data';
import { Back, CoverBox, Failure } from './parts';

function ChapterRow({ t, chapter }: { t: Translate; chapter: Chapter }) {
  return (
    <li data-ref={chapter.ref} data-locked={chapter.locked ? '' : undefined}>
      <Card variant="row" className={cn('flex min-h-[38px] items-center gap-[10px] px-[12px] py-[8px]', chapter.locked && 'text-muted-dim')}>
        <span className="min-w-0 flex-1 truncate text-13 leading-[1.25]">{chapter.title}</span>
        {chapter.locked && <Lock className="size-[14px] shrink-0" role="img" aria-label={t('browse.locked')} data-tip={t('browse.locked')} />}
      </Card>
    </li>
  );
}

export function ItemView({ t, source, itemRef }: { t: Translate; source: string; itemRef: string }) {
  const { data: item, error, refetch } = useItem(source, itemRef);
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
            {item.chapters.map((c, i) => <ChapterRow key={`${i}:${c.ref}`} t={t} chapter={c} />)}
          </ol>
        </>
      )}
    </div>
  );
}
