// reader.tsx — the reader as the one page draws it (at /reader?g=…, 1.3's page until 2026-11-26): its
// frame, and the engine (app/js/reader.js, or engine X: src/reader-x) started in it. The engine and the chrome are the reader's
// own, as on its page; what it asks the one page to draw (reader settings, the keys list, the page's
// right-click menu, page properties, the feedback dialog) is drawn beside the frame (./reader/parts.tsx),
// through hosts made for each start: reader settings' and the keys list's are handed to the engine, the
// others registered for its modules.
//
// The frame is the markup 1.3's page had in its body (./reader/frame.ts), drawn by React once and never
// again: the engine owns everything inside it. Each start has a frame of its own: the route is keyed on
// the gallery (?g=), so another gallery is another frame and another engine, and a frame leaves the
// document with its stopped engine (a stopped engine's scope lives as long as its frame).
//
// Before the frame's first paint (a layout effect): the reader's mark on <html> (data-reader, which
// its stylesheet's document rules hold to), the names 1.3's page set from its head (./reader/names.ts),
// the page's title, the frame's words in the person's language, and the engine started. Its stylesheet
// (app/reader.css, the file 1.3's page linked) is in the document before the route draws: the route
// table names it, and it comes with the route's chunk (build/start.mjs, vite.config.ts). Leaving, or
// another gallery, stops the engine (it saves the place) and takes all of it away again. While it runs, a gallery
// of a built-in source has its pages fetched around where it is read (@lib/browse-read.js follow: it hears the
// position the engine broadcasts, and does nothing where no built-in source can be reached); one of a source the
// desktop app runs installed, there, told where it is read.
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StatusToast } from '@/components/ui/toast';
import type { Hosts } from '@/reader-x/engine';
import { useLocation, useNavigate } from 'react-router';
import { startEngine } from '@/reader-x/pick';
import { dropOpening, warmOpening } from '@lib/reader-opening.js';
import { follow } from '@lib/browse-read.js';
import { applyTranslations, t } from '@lib/i18n.js';
import { keptSearch, searching } from '@/lib/kept-search';
import { goTo } from '@/lib/links';
import { dismissSince, noticeMark } from '@/lib/notice-store';
import { FRAME } from './reader/frame';
import { ReaderParts, hostReaderParts } from './reader/parts';
import { settingsHost } from './reader/settings-store';
import { keysHost } from './reader/keys-store';
import { setReaderNames, takeReaderNames } from './reader/names';

type Go = (path: string) => void;

// What the reader reads before its first page (its opening: @lib/reader-opening.js), read ahead as a link to it
// is pressed or rested on (app.tsx, links.ts), and taken by the engine as it starts, read or still being read.
// Nothing waits for it: the move to the reader is never held for it (held until the first page was decoded, a press
// with no rest before it drew the reader after the reads instead of beside them: 124 → 166 ms to the first page).
// `cool`: the person has gone elsewhere; what was read is let go.
export function warm(url: URL) {
  const g = url.searchParams.get('g');
  if (g) warmOpening(g, url.searchParams.get('page') || url.searchParams.get('p') || '');
}
export function cool() {
  dropOpening();
}

const ReaderFrame = memo(function ReaderFrame({ go, modeToast }: Pick<Hosts, 'go' | 'modeToast'>) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.reader = '';
    setReaderNames(html, localStorage);
    document.title = 'Shiori — Reader';
    applyTranslations(frame.current as unknown as Document);   // its words (1.3's page had boot.js fill them)
    const mark = noticeMark();
    const unhost = hostReaderParts();
    const unfollow = follow();   // (before the start, so its first position is heard)
    // reader settings and the keys list, drawn beside the frame; the engine the person chose (src/reader-x/pick.ts)
    const reader = startEngine({ go, modeToast, settings: settingsHost(), keys: keysHost() }, frame.current!);
    return () => {
      reader.stop();   // (it closes what it asked the parts to show)
      unfollow();
      unhost();
      dismissSince(mark);   // its questions go with it, as with its page
      takeReaderNames(html);
      delete html.dataset.reader;
    };
  }, [go, modeToast]);
  return <div ref={frame} className="reader-frame" dangerouslySetInnerHTML={FRAME} />;
});

// Keep feedback across an engine restart in the same gallery, and leave the frame
// alone as the latest message replaces the previous one.
const labels = {
  single: 'kb.single', double: 'kb.double', strip: 'kb.strip', 'double-strip': 'kb.double_strip',
  translate: 'page.translation', study: 'rd.tip_study', off: 'page.original',
};
function ReaderSession({ go }: { go: Go }) {
  const [message, setMessage] = useState({ text: '', seq: 0 });
  const modeToast = useCallback<Hosts['modeToast']>(mode => {
    const text = t(labels[mode]);
    setMessage(last => ({ text, seq: last.seq + 1 }));
  }, []);
  return (
    <>
      <ReaderFrame go={go} modeToast={modeToast} />
      <StatusToast {...message} duration={1500} className="reader-mode-toast" />
    </>
  );
}

export default function Reader() {
  const navigate = useNavigate();
  const g = new URLSearchParams(useLocation().search).get('g') ?? '';
  const go = useRef<Go>((path) => { goTo(navigate, path === '' || path === 'browse' ? searching(path, keptSearch()) : path); }).current;
  return (
    <>
      <ReaderSession key={g} go={go} />
      <ReaderParts />
    </>
  );
}
