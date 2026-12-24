// What a page of galleries' rows shares wherever it is drawn (the overview; Browse's view of a series): where a gallery
// opens in the reader, the page grids' thumbnail engine, and which rows' pages were left open.
import { useEffect, useState } from 'react';
import * as api from '@lib/api.js';
import { imageToBlob, resizeToWidth } from '@lib/image-util.js';
import { STORED_THUMB_W, storedThumb, thumbFits } from '@lib/page-thumb-store.js';
import type { Translate } from '@/lib/i18n';
import { siteRoot } from '../../entry';
import { createGridEngine } from './parts';

export const readerHref = (gid: string) => `reader?g=${encodeURIComponent(String(gid))}`;

// The page's engine: made as the page is first drawn, stopped as it is left.
export function usePageGrids(t: Translate) {
  const [grids] = useState(() => createGridEngine({
    pages: api.pages as never, imageToBlob: imageToBlob as never, resizeToWidth: resizeToWidth as never,
    worker: () => new Worker(new URL(`${siteRoot}app/js/thumb-worker.js`, location.origin), { type: 'module' }),
    stored: { width: STORED_THUMB_W, fits: thumbFits, get: storedThumb },
    readerHref: (gid, n) => `${readerHref(gid)}&page=${n}`,
    noPages: () => t('ov.no_pages'),
  }));
  useEffect(() => () => grids.stop(), [grids]);
  return grids;
}

// The chapters whose pages were open (each by an id of the page's own), by history entry (the router's key for it; the
// last ENTRIES): a page come Back or Forward to shows them open as it was left, as a document the browser kept did, so the page is as tall as it was and the scroll it had holds. Arrived at anew (another entry),
// none is open.
const ENTRIES = 20;
const openedRows = new Map<string, Set<string>>();
export function rowsOpenedAt(entry: string) {
  return {
    has: (id: string) => !!openedRows.get(entry)?.has(id),
    set(id: string, open: boolean) {
      let rows = openedRows.get(entry);
      if (!rows) {
        if (!open) return;
        openedRows.set(entry, rows = new Set());
        for (const oldest of openedRows.keys()) { if (openedRows.size <= ENTRIES) break; openedRows.delete(oldest); }
      }
      if (open) rows.add(id); else rows.delete(id);
    },
  };
}
