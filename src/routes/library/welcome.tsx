// welcome.tsx — what the library shows when it has no galleries to show.
//
//   LibraryWelcome  nothing in the library yet (no search, no filter): Shiori's bookmark over a title,
//                   a line on how to start and Import (files or a folder: a picker takes one kind or
//                   the other). The bookmark floats; pressed, it does one of three moves at random and
//                   says the next of its lines (what imports; Browse, where there is something to
//                   browse) in a bubble over it, gone 6 s after the last press. Nothing is said
//                   unless it is pressed. The line block (#libraryWelcomeText) takes any line put
//                   after the app's.
//   LibraryNoMatch  a search or a filter that finds nothing: the bookmark looking round, what was
//                   looked for, and the way back (Clear search, Clear filters).
//
// Every motion eases registered numbers, never a transform (rule 29: welcome.css).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { browsable, watchBrowsable } from '@lib/browsable.js';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import type { Translate } from '@/lib/i18n';
import { ImportMenu } from './import-menu';
import './welcome.css';

const MOVES = ['wiggle', 'hop', 'turn'] as const;
const SAID_FOR_MS = 6000;

// The bookmark with a face (icons/shiori-logo.svg's, on no tile), in the brand colour.
function Bookmark() {
  return (
    <svg viewBox="0 0 96 96" aria-hidden className="mascot-art">
      <g transform="rotate(-6 48 48)">
        <path className="mascot-fill" d="M28 28c0-10 6-15 15-15h10c9 0 15 5 15 15v44c0 7-5 9-10 5L48 68 38 77c-5 4-10 2-10-5z" />
        <g className="mascot-eyes"><circle cx="40" cy="42" r="3.6" /><circle cx="56" cy="42" r="3.6" /></g>
        <circle className="mascot-cheek" cx="34.5" cy="49.5" r="3.8" /><circle className="mascot-cheek" cx="61.5" cy="49.5" r="3.8" />
        <path className="mascot-smile" d="M45 47.5q3 3.5 6 0" />
      </g>
    </svg>
  );
}

function Mascot({ t }: { t: Translate }) {
  const canBrowse = useSyncExternalStore(watchBrowsable, browsable);
  const lines: ReactNode[] = [
    t('lib.mascot_hi'),
    t('lib.mascot_types'),
    ...(canBrowse ? [withBold(t('lib.mascot_browse', { browse: '\u0000' }), t('nav.browse'))] : []),
  ];
  const [press, setPress] = useState<{ n: number; move: string } | null>(null);
  const [said, setSaid] = useState<number | null>(null);
  const quiet = useRef(0);
  useEffect(() => () => clearTimeout(quiet.current), []);
  const onPress = () => {
    const n = (press?.n ?? -1) + 1;
    setPress({ n, move: MOVES[Math.floor(Math.random() * MOVES.length)] });
    setSaid(n);
    clearTimeout(quiet.current);
    quiet.current = window.setTimeout(() => setSaid(null), SAID_FOR_MS);
  };
  return (
    <div className="mascot-stage" data-idle="float">
      {/* (Always there, empty when quiet, so a screen reader is told each line as it is said.) */}
      <div className="mascot-bubble" role="status">{said == null ? null : lines[said % lines.length]}</div>
      <button type="button" className="mascot" aria-label={t('lib.mascot')} onClick={onPress}>
        {/* A new press starts its move again (a new element). */}
        <span key={press?.n ?? -1} className="mascot-move" data-move={press?.move}><Bookmark /></span>
      </button>
      <span className="mascot-shadow" aria-hidden />
    </div>
  );
}

// A line with one word in bold, put in where the translation has its placeholder (\u0000).
function withBold(line: string, word: string) {
  const [before, after = ''] = line.split('\u0000');
  return <>{before}<b className="font-bold">{word}</b>{after}</>;
}

export function LibraryWelcome({ t, onFiles, onFolder }: { t: Translate; onFiles: () => void; onFolder: () => void }) {
  return (
    <EmptyState className="empty lib-welcome" data-empty="library">
      <Mascot t={t} />
      <h2 className="mt-[14px] text-18 leading-[1.35] font-bold text-foreground">{t('lib.empty_title')}</h2>
      <div id="libraryWelcomeText" className="mt-[6px] leading-[1.6]">
        <p>{t('lib.empty_sub')}</p>
      </div>
      <div className="mt-[16px] flex flex-wrap items-center justify-center gap-x-[12px] gap-y-[8px]">
        {/* A pill, 40 tall, in every look. */}
        <ImportMenu t={t} onFiles={onFiles} onFolder={onFolder}
          trigger={<Button id="welcomeImportBtn" variant="tint" tone="warning" rest="filled" size="default" coarse="44"
            className="h-[40px] min-h-[40px] gap-[6px] rounded-pill px-[22px] text-14 font-extrabold" />}>
          {t('nav.import')}<ChevronDown className="size-[14px]" />
        </ImportMenu>
        <span>{t('lib.empty_drop')}</span>
      </div>
    </EmptyState>
  );
}

export function LibraryNoMatch({ t, query, filtered, onClearSearch, onClearFilters }:
  { t: Translate; query: string; filtered: boolean; onClearSearch: () => void; onClearFilters: () => void }) {
  return (
    <EmptyState className="empty lib-welcome" data-empty="no-match">
      <div className="mascot-stage" data-idle="look" aria-hidden>
        <span className="mascot"><span className="mascot-move"><Bookmark /></span></span>
        <span className="mascot-shadow" />
      </div>
      <h2 className="mt-[14px] text-18 leading-[1.35] font-bold [overflow-wrap:anywhere] text-foreground">
        {query ? t('lib.nomatch_for', { q: query }) : t('lib.nomatch')}
      </h2>
      <p className="mt-[6px] leading-[1.6]">{t(query && filtered ? 'lib.nomatch_both' : query ? 'lib.nomatch_search' : 'lib.nomatch_filters')}</p>
      <div className="mt-[16px] flex flex-wrap justify-center gap-[8px]">
        {query && <Button variant="outline" size="default" coarse="44" onClick={onClearSearch}>{t('lib.clear_search')}</Button>}
        {filtered && <Button variant="outline" size="default" coarse="44" onClick={onClearFilters}>{t('lib.clear_filters')}</Button>}
      </div>
    </EmptyState>
  );
}
