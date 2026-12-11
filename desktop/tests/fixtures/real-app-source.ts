// real-app-source.ts — the installed source real-app.e2e.ts runs in the real app, as its working folder: one that needs
// no network at all. Everything it answers is made in its frame: its lists and items from a table, and its pictures
// from bytes it carries (its own `page` and `cover`), one page served in shuffled tiles and put back with h.arrange.
// Its site, which it never asks, signs in in a window. Every name in it is one set aside for examples.
import { crc32, deflateSync } from 'node:zlib';
import type { Manifest } from '../../../src/sources/types.ts';

export const ID = 'local';
export const NAME = 'Local example';

export const manifest = (): Manifest => ({
  spec: '1.0', id: ID, name: NAME, home: 'https://example.org', kind: 'both', adult: false, languages: ['en'],
  hosts: ['example.org'], pace: { basis: { from: 'default' } },
  lists: ['popular'], search: { tags: ['tag'] }, refs: { item: { link: '{home}/title/{ref}', reads: ['{home}/title/{ref}'] } }, gives: ['cover'],
  auth: { kind: 'window', unlocks: ['adult'], page: 'https://example.org/login', cookies: ['example.org'] },
});

// A PNG of RGB pixels.
const chunk = (type: string, data: Buffer) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
export function pngOf(w: number, h: number, rgb: (x: number, y: number) => number[]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// The page served in tiles: TILE_W × TILE_H, every pixel its own colour, its top cut in tiles of TILE and shuffled (the
// tile at place i is the original's SHUFFLE[i]), its bottom rows as they are; a move for each tile puts it back.
export const [TILE_W, TILE_H, TILE] = [48, 36, 16];
const SHUFFLE = [4, 0, 5, 2, 1, 3];
const tileAt = (i: number) => [(i % 3) * TILE, Math.floor(i / 3) * TILE] as const;
export const colourAt = (x: number, y: number) => [(x * 5) & 255, (y * 7) & 255, (x * 13 + y * 29) & 255];
const scrambledAt = (x: number, y: number) => {
  if (y >= 2 * TILE) return colourAt(x, y);
  const i = Math.floor(y / TILE) * 3 + Math.floor(x / TILE);
  const [sx, sy] = tileAt(i), [ox, oy] = tileAt(SHUFFLE[i]!);
  return colourAt(ox + x - sx, oy + y - sy);
};
const MOVES = SHUFFLE.map((j, i) => [...tileAt(i), TILE, TILE, ...tileAt(j)]);

/** What the source lists: works and chapters by their page count and how long each page takes (ms). */
export const WORKS: Record<string, { title: string; pages: number; slow?: number }> = {
  w1: { title: 'Work one', pages: 12, slow: 150 },
  w2: { title: 'Work two', pages: 20, slow: 400 },
  w4: { title: 'Work four', pages: 6 },
  tiles: { title: 'Tiles', pages: 1 },
};
export const SERIES: Record<string, { title: string; chapters: { ref: string; number: number; pages: number; slow?: number }[] }> = {
  s1: { title: 'Series cats', chapters: [{ ref: 's1-1', number: 1, pages: 12 }, { ref: 's1-2', number: 2, pages: 4 }] },
  s2: { title: 'Series two', chapters: [1, 2, 3].map((n) => ({ ref: `s2-${n}`, number: n, pages: 5 })) },
  s3: { title: 'Series three', chapters: [1, 2].map((n) => ({ ref: `s3-${n}`, number: n, pages: 8, slow: 300 })) },
};

/** The source, one plain script that leaves its `open` at `source`, with its tables and pictures in it. */
export function script(): string {
  const page = pngOf(60, 86, (x, y) => [(x * 4) & 255, (y * 3) & 255, 160]).toString('base64');
  const cover = pngOf(30, 43, () => [200, 120, 40]).toString('base64');
  const scrambled = pngOf(TILE_W, TILE_H, scrambledAt).toString('base64');
  return `globalThis.source = (h) => {
  const WORKS = ${JSON.stringify(WORKS)}, SERIES = ${JSON.stringify(SERIES)}, MOVES = ${JSON.stringify(MOVES)};
  const PAGE = ${JSON.stringify(page)}, COVER = ${JSON.stringify(cover)}, SCRAMBLED = ${JSON.stringify(scrambled)};
  // (A picture as h.picture would answer it, from bytes carried here.)
  const picture = (b64) => ({ bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer, type: 'image/png', width: 0, height: 0, took: 0, headers: {} });
  // (The frame has no timers: a slow page is a page that takes its time.)
  const take = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
  const chapterOf = (ref) => Object.values(SERIES).flatMap((s) => s.chapters).find((c) => c.ref === ref);
  const cards = () => [...Object.entries(SERIES), ...Object.entries(WORKS)].map(([ref, it]) => ({ ref, title: { en: it.title }, cover: { cover: ref } }));
  return {
    async list() { return { items: cards(), next: null }; },
    async search(query) { return { items: cards().filter((c) => c.title.en.toLowerCase().includes(String(query).toLowerCase())), next: null }; },
    async item(ref) {
      if (ref === 'locked') throw Object.assign(new Error('the site wants someone signed in'), { code: 'sign-in' });
      if (SERIES[ref]) return { ref, title: { en: SERIES[ref].title }, cover: { cover: ref }, chapters: SERIES[ref].chapters.map(({ ref, number }) => ({ ref, number })) };
      if (WORKS[ref]) return { ref, title: { en: WORKS[ref].title }, cover: { cover: ref }, counts: { pages: WORKS[ref].pages } };
      throw Object.assign(new Error('no such item'), { code: 'not-found' });
    },
    async pages(ref) {
      const n = WORKS[ref]?.pages ?? chapterOf(ref)?.pages;
      if (!n) throw Object.assign(new Error('no such item'), { code: 'not-found' });
      return Array.from({ length: n }, (_, i) => ({ picture: { ref, n: i + 1 } }));
    },
    async page(p) {
      take(WORKS[p.ref]?.slow ?? chapterOf(p.ref)?.slow ?? 0);
      return p.ref === 'tiles' ? h.arrange(picture(SCRAMBLED), MOVES) : picture(PAGE);
    },
    async cover() { return picture(COVER); },
    async account() { return null; },
    derive(kept) { return { ref: String(kept.ref), title: { en: String(kept.ref) } }; },
  };
};
`;
}
