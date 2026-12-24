// A single work's pages as small thumbnails (an item that answers `thumbs`: app/js/sources/README.md), as the
// overview's page grid shows a gallery's pages (../overview/gallery.css: the same grid, tiles, sizes and page numbers).
// A tile for each of its pages is there from the first frame (their count known: the item's details' or its length),
// each the tile's own ground until its picture comes, so nothing moves.
//
// The thumbnails are asked of the engine a part at a time (thumbs(ref, next)), only as the grid comes near the
// window: the first part once the grid is within 800px of it, each next once the first tile not yet answered is (the
// person opening the work and scrolling is all the page tells the source; the source decides and makes its own
// requests). A tile's picture travels as a cover does (engine.cover); a sheet holding several pages' is asked for once
// however many it holds, and each page's part cut out of it (createImageBitmap) and drawn whole in one frame once
// decoded. Memory only: nothing is written anywhere. A tile pressed opens the work in the reader at its page.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { formatCount } from '@lib/format.js';
import { Eyebrow } from '@/components/ui/text';
import type { Translate } from '@/lib/i18n';
import { engine, type Thumb } from './data';
import { useNear } from './parts';

const KEPT = 5 * 60_000;

// The pictures asked for, by source and value (a sheet once for all its pages), the least lately asked going first.
const pictures = new Map<string, Promise<Blob>>();
function pictureOf(source: string, value: string) {
  const key = `${source} ${value}`;
  let blob = pictures.get(key);
  if (!blob) {
    blob = engine.cover(source, value).then(({ bytes, type }) => new Blob([bytes], { type }));
    blob.catch(() => pictures.delete(key));
    if (pictures.size >= 60) pictures.delete(pictures.keys().next().value!);
  } else pictures.delete(key);
  pictures.set(key, blob);
  return blob;
}
async function bitmapOf(source: string, thumb: Thumb) {
  const p = thumb.picture;
  if (typeof p === 'string') return createImageBitmap(await pictureOf(source, p));
  return createImageBitmap(await pictureOf(source, p.picture), p.x, p.y, p.w, p.h);
}

// A tile's picture: nothing until it is decoded, then drawn in the frame it is shown.
function Picture({ source, thumb }: { source: string; thumb: Thumb }) {
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(thumb.picture);
  useEffect(() => {
    let live = true, made: ImageBitmap | null = null;
    bitmapOf(source, thumb).then((b) => { made = b; if (live) setBitmap(b); else b.close(); }, () => {});
    return () => { live = false; made?.close(); setBitmap(null); };
  }, [source, key]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !bitmap) return;
    el.width = bitmap.width;
    el.height = bitmap.height;
    el.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return bitmap ? <canvas ref={canvas} aria-hidden="true" /> : null;
}

// Within a tile not answered yet: asks for the next part once it comes within 800px of the window.
function Next({ onNear }: { onNear: () => void }) {
  const self = useRef<HTMLSpanElement>(null);
  const near = useNear(self, null, '0px 0px 800px');
  useEffect(() => { if (near) onNear(); }, [near]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={self} className="browse-thumb-next" aria-hidden="true" />;
}

type ThumbsProps = { t: Translate; source: string; itemRef: string; count: number; onRead: (page: number) => void };

// The grid alone: a work's under its heading (Thumbs), or a chapter's under its row (./item.tsx; `className`, the
// overview's for one there). A count not known is learnt from the first part.
export function ThumbGrid({ t, source, itemRef, count, onRead, className }: ThumbsProps & { className: string }) {
  const grid = useRef<HTMLDivElement>(null);
  const near = useNear(grid, null, '0px 0px 800px');
  const { data, hasNextPage, isFetching, fetchNextPage } = useInfiniteQuery({
    queryKey: ['browse', 'thumbs', source, itemRef],
    queryFn: ({ pageParam }) => engine.thumbs(source, itemRef, pageParam),
    initialPageParam: null as unknown,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: near, staleTime: KEPT, gcTime: KEPT, retry: false,
  });
  const parts = data?.pages.length ?? 0;
  const got = new Map((data?.pages ?? []).flatMap((p) => p.items).map((it) => [it.page, it]));
  const total = Math.max(count, ...got.keys(), 0);
  const firstMissing = Array.from({ length: total }, (_, i) => i + 1).find((n) => !got.has(n));
  return (
    <div ref={grid} className={className}>
      {Array.from({ length: total }, (_, i) => {
        const n = i + 1, thumb = got.get(n);
        return (
          <button key={n} type="button" className="ov-page browse-thumb" data-page={n} aria-label={t('page.of', { n, total })} onClick={() => onRead(n)}>
            {thumb && <Picture source={source} thumb={thumb} />}
            <span className="ov-page-num">{n}</span>
            {n === firstMissing && parts > 0 && hasNextPage && !isFetching && <Next key={parts} onNear={() => fetchNextPage()} />}
          </button>
        );
      })}
    </div>
  );
}

// (`end`: what stands at its heading's end.)
export function Thumbs({ end, ...props }: ThumbsProps & { end?: ReactNode }) {
  return (
    <>
      <div className="mb-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[8px]">
        <Eyebrow as="h2" size="md" className="m-0 flex grow items-baseline gap-[8px]">
          {props.t('card.pages')}
          <span className="font-normal tracking-normal text-muted-dim tabular-nums">{formatCount(props.count)}</span>
        </Eyebrow>
        {end}
      </div>
      <ThumbGrid {...props} className="ov-pages browse-thumbs" />
    </>
  );
}
