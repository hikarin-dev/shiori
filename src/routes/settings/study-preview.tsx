// study-preview.tsx — what the study choices do, shown as a strip of a manga page: one scene in two
// panels, the original and then its translation, a slanted gutter between them (one over the other in a
// panel of 480px or less). The two are one drawing, so that only the words differ, as on a page.
//
// The words stand at one place, size and angle either way, as in the reader. As an image they have
// the style they were lettered in; as text they are plain letters on the bubble, to be selected while Ctrl is
// held. The strip's colours are its own, whichever look is on, as a page's are.
import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { addStudyFonts } from '@/lib/study-fonts';
import { cn } from '@/lib/utils';
import './study-preview.css';

// The focus lines, toward the panel's middle: wedges, no two alike (and the same ones at every drawing).
const LINES = Array.from({ length: 56 }, (_, i) => {
  const uneven = (k: number) => Math.abs(Math.sin((i + 1) * k));
  const turn = ((i + uneven(12.9) * .7) / 56) * Math.PI * 2, wide = .008 + uneven(78.2) * .016, near = 104 + uneven(37.7) * 46;
  const at = (angle: number, r: number) => `${(Math.cos(angle) * r).toFixed(1)} ${(Math.sin(angle) * r * .8).toFixed(1)}`;
  return `M${at(turn, near)}L${at(turn - wide, 420)}L${at(turn + wide, 420)}Z`;
}).join('');

// Shiori's bookmark (the logo's shape), a book in the air.
const Reader = () => (
  <svg className="study-reader" viewBox="4 0 92 88" aria-hidden="true">
    <path className="study-arm" d="M31 49Q19 50 17 60M66 46Q77 43 78 33" />
    <g transform="translate(78 20) rotate(12)">
      <path className="study-book" d="M-10-14h17q3 0 3 3v23q0 3-3 3h-17z" />
      <path className="study-book-pages" d="M-10 10h20M-10 15q-3 0-3-2.5t3-2.5v-24q-3 0-3 3v21" />
      <path className="study-book-mark" d="M-1-14v11l3-2.5 3 2.500v-11z" />
    </g>
    <g transform="rotate(-6 48 48)">
      <path className="study-body" d="M28 28c0-10 6-15 15-15h10c9 0 15 5 15 15v44c0 7-5 9-10 5L48 68 38 77c-5 4-10 2-10-5z" />
      <circle className="study-cheek" cx="34.5" cy="47.5" r="3.8" /><circle className="study-cheek" cx="61.5" cy="47.5" r="3.8" />
      <g className="study-eyes"><circle cx="40" cy="39.5" r="3.6" /><circle cx="56" cy="39.5" r="3.6" /></g>
      <path className="study-mouth" d="M43.5 45q4.5 1.5 9 0-.5 8.5-4.5 8.500t-4.5-8.500z" />
    </g>
  </svg>
);

function Panel({ side, children }: { side: 'original' | 'translation'; children: ReactNode }) {
  return (
    <div className={cn('study-panel', `study-preview-${side}`)}>
      <svg className="study-lines" viewBox="-200 -100 400 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d={LINES} /></svg>
      <div className="study-scene">
        <Reader />
        <div className="study-bubble">
          <svg viewBox="0 0 220 130" preserveAspectRatio="none" aria-hidden="true">
            {/* The bubble and its tail are one outline; under it, its tone, printed a little off. */}
            {['study-bubble-tone', 'study-bubble-shape'].map((name) => (
              <path key={name} className={name} vectorEffect="non-scaling-stroke"
                d="M116 6C173 4 214 28 214 62c0 35-41 58-98 58-22 0-42-3-58-9-8 7-22 13-42 13 11-7 17-16 19-26C16 88 6 76 6 62 6 28 59 8 116 6z" />
            ))}
          </svg>
          {children}
        </div>
      </div>
    </div>
  );
}

// Ctrl held, the text can be selected, as the reader's can (reader.js _setStudyTextSelectable).
function useSelecting() {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stop = new AbortController(), on = { signal: stop.signal };
    const held = (yes: boolean) => { strip.current?.toggleAttribute('data-selecting', yes); };
    const key = (e: KeyboardEvent) => held(e.ctrlKey);
    addEventListener('keydown', key, on);
    addEventListener('keyup', key, on);
    addEventListener('blur', () => held(false), on);
    return () => stop.abort();
  }, []);
  return strip;
}

const FULL = <span className="study-full">！</span>;
const TRANSLATION = <>Let's keep<br />reading!</>;

export function StudyPreview({ original, translation, font, furigana }: { original: string; translation: string; font: string; furigana: boolean }) {
  useEffect(addStudyFonts, []);
  const strip = useSelecting();
  return (
    <div ref={strip} id="studyPreview" className="study-preview" data-original={original} data-translation={translation} data-font={font} data-furigana={furigana ? 'on' : 'off'}>
      <Panel side="original">
        {original === 'image'
          ? <span key="image" className="study-words study-lettering" data-raster="original"><span>続きを読もう{FULL}</span></span>
          : <span key="text" className="study-words study-dom-original"><span><ruby>続<rt>つづ</rt></ruby>きを<ruby>読<rt>よ</rt></ruby>もう{FULL}</span></span>}
      </Panel>
      <div className="study-gutter"><span><ArrowRight aria-hidden strokeWidth={2.4} /></span></div>
      <Panel side="translation">
        {translation === 'hardcoded_images'
          ? <span key="image" className="study-words study-lettering" data-raster="translation"><span>{TRANSLATION}</span></span>
          : <span key="text" className="study-words study-dom-translation"><span>{TRANSLATION}</span></span>}
      </Panel>
    </div>
  );
}
