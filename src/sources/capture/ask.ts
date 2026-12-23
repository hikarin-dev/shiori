// capture/ask.ts — the host's own script on a site's page asking the source's (./serve.ts). Every answer is checked
// here: what a source says of a page is read as any other answer of its is, and one that doesn't fit is no answer.
import type { Listed, Read, Shows } from '../types.ts';
import { answered, asked, ready, type Call, type Reply } from './wire.ts';

const REF = /^[^\s\u0000-\u001f]{1,128}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRef = (v: unknown): v is string => typeof v === 'string' && REF.test(v);
const isSmall = (v: unknown): v is NonNullable<Shows['picture']> => v !== undefined && v !== null && JSON.stringify(v).length <= 2000;
const isPage = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100_000;
const https = (v: unknown): v is string => typeof v === 'string' && v.startsWith('https://') && URL.canParse(v);

export function readOpen(v: unknown): Read | null {
  if (!isObject(v) || !isRef(v.ref) || (v.chapter !== undefined && !isRef(v.chapter))) return null;
  return { ref: v.ref, ...(v.chapter !== undefined ? { chapter: v.chapter as string } : {}), ...(isSmall(v.kept) ? { kept: v.kept } : {}) };
}
export function readShows(v: unknown): Shows | null {
  if (isPage(v)) return { n: v };
  if (!isObject(v)) return null;
  const file = https(v.file) || (typeof v.file === 'string' && v.file.startsWith('blob:')) ? { file: v.file as string } : {};
  if (isPage(v.n)) return { n: v.n, ...(isSmall(v.picture) ? { picture: v.picture } : {}), ...file };
  return typeof v.holds === 'string' && v.holds.length >= 8 && v.holds.length <= 256 ? { holds: v.holds, ...file } : null;
}
/** The cards that fit, each ref once. */
export function readListed(v: unknown): Listed[] | null {
  if (!Array.isArray(v)) return null;
  const byRef = new Map<string, Listed>();
  for (const card of v.slice(0, 500)) {
    if (!isObject(card) || !isRef(card.ref) || byRef.has(card.ref)) continue;
    const title = typeof card.title === 'string' ? card.title.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    byRef.set(card.ref, { ref: card.ref, ...(https(card.link) ? { link: card.link } : {}), ...(title ? { title } : {}), ...(https(card.cover) ? { cover: card.cover } : {}) });
  }
  return [...byRef.values()];
}

export interface Asking {
  /** The reader's pictures, as a selector. */
  pictures: string;
  open(): Read | null;
  page(img: Element): Shows | null;
  listed(): Listed[] | null;
}

/** Calls `then` once the source's side of `event` answers in `doc`: at once where it was there first. */
export function askCapture(doc: Document, event: string, then: (asking: Asking) => void): void {
  let last = 0;
  const ask = (call: Call, on: EventTarget = doc): unknown => {
    const id = ++last;
    let reply: Reply | undefined;
    const hear = (e: Event) => { const said = JSON.parse((e as CustomEvent<string>).detail) as Reply; if (said.id === id) reply = said; };
    doc.addEventListener(answered(event), hear);
    on.dispatchEvent(new CustomEvent(asked(event), { detail: JSON.stringify({ id, call }) }));
    doc.removeEventListener(answered(event), hear);
    if (reply?.error) console.warn('[shiori] a source couldn\'t read its site\'s page:', reply.error);
    return reply?.value;
  };
  const start = () => {
    const pictures = ask('pictures');
    if (typeof pictures !== 'string' || !pictures) return false;
    then({ pictures, open: () => readOpen(ask('open')), page: (img) => readShows(ask('page', img)), listed: () => readListed(ask('listed')) });
    return true;
  };
  if (!start()) doc.addEventListener(ready(event), start, { once: true });
}
