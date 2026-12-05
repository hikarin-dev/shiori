// The Browse page's covers: a source's picture, from the engine as bytes (browse.js cover), shown through an
// object URL. Memory only: nothing of a cover is written anywhere.
//
// A cover is asked for once its card is on or near the screen (`wanted`), never before; one asked for is kept
// (KEPT, the least lately shown going first), so a view come back to shows its covers without asking again.
// An object URL lives while a card shows its cover or the cache keeps it, and is revoked once neither does.
// A cover is shown as it will stay: its fit in the card's portrait box (filling it, or whole in it with a glow
// when it is landscape: src/lib/cover-fit.ts, the library card's) is worked out before the picture is shown,
// and both come in one frame. One that fails shows the card's empty ground, and is asked for again only when
// a card shows it anew.
import { useEffect, useState } from 'react';
import { fitComing, fitNow, type Fit } from '@/lib/cover-fit';
import { engine } from './data';

export type Shown = { src: string; fit: Fit };
type Entry = { url: string | null; blob: Blob | null; fit: Fit | null; asked: Promise<string | null>; users: number };

const KEPT = 150;
const kept = new Map<string, Entry>();   // in the order last shown

function ask(key: string, source: string, value: string): Entry {
  const entry: Entry = { url: null, blob: null, fit: null, users: 0, asked: Promise.resolve(null) };
  entry.asked = engine.cover(source, value).then(
    ({ bytes, type }) => (entry.url = URL.createObjectURL(entry.blob = new Blob([bytes], { type }))),
    () => { if (kept.get(key) === entry) kept.delete(key); return null; },
  );
  kept.set(key, entry);
  return entry;
}

function letGo() {
  for (const [key, entry] of kept) {
    if (kept.size <= KEPT) break;
    if (entry.users || !entry.url) continue;
    URL.revokeObjectURL(entry.url);
    kept.delete(key);
  }
}

// An entry's cover where it can be shown at once: its fit kept with it, or one cover-fit knows at once.
function shownOf(entry: Entry | undefined): Shown | null {
  if (!entry?.url) return null;
  entry.fit ??= fitNow(entry.url);
  return entry.fit ? { src: entry.url, fit: entry.fit } : null;
}

// The picture of cover `value` of `source` the page holds or is asking for (null where it has none), so what it
// shows isn't asked for again.
export function heldCover(source: string, value: string | null | undefined): Promise<Blob | null> | null {
  const entry = value ? kept.get(`${source} ${value}`) : undefined;
  return entry ? entry.asked.then(() => entry.blob) : null;
}

// The cover `value` of `source`, once it can be shown as it will stay (null until then, and where there is none).
export function useCover(source: string, value: string | null | undefined, wanted: boolean): Shown | null {
  const key = value ? `${source} ${value}` : null;
  const [shown, setShown] = useState<Shown | null>(() => (key ? shownOf(kept.get(key)) : null));
  useEffect(() => {
    if (!key) return;
    let entry = kept.get(key);
    if (!entry && !wanted) return;
    entry ??= ask(key, source, value!);
    kept.delete(key);
    kept.set(key, entry);
    entry.users++;
    let live = true;
    const held = entry;
    held.asked.then((url) => {
      if (!url) return;
      const now = shownOf(held);
      if (now) { if (live) setShown((was) => (was?.src === url ? was : now)); return; }
      fitComing(url).then((fit) => {
        held.fit = fit;
        if (live) setShown({ src: url, fit });
      });
    });
    // (Let go after the change of view has drawn its cards: one coming back has taken up its cover by then.)
    return () => { live = false; held.users--; setTimeout(letGo); };
  }, [key, wanted]);   // eslint-disable-line react-hooks/exhaustive-deps
  return key ? shown : null;
}
