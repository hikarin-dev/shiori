// quality.ts — the quality a gallery's pictures are fetched in, of a source whose site gives them in more than one
// (its setting `quality`, S6.4: an option each, the best first, its default what the site's own reader shows).
//
// A gallery has one quality at a time, kept in its record as `quality` where it isn't the reader's: the one its first
// page was stored in. It is read on in that; one with no page, in the quality the person chose for the source, else the
// reader's. A download is in the one asked for with it, else the one chosen, else the gallery's; in another than its
// pages have, it stores every page again (./downloads.ts).
import type { Manifest, Setting } from '../sources/types.ts';

/** The setting that says the qualities a source's pictures come in; null where they come in one. */
export const qualitySetting = (m: Manifest): Setting | null => m.settings?.find((s) => s.id === 'quality' && s.kind === 'one') ?? null;

export interface Quality {
  /** What its pages are fetched in. */
  use: string;
  /** What the pages it has are in; null where it has none. */
  held: string | null;
  /** What the source gives where nothing is said with a call: the one chosen, else the reader's. */
  standing: string;
  /** The site's own reader's. */
  reader: string;
}
/** `marked`: the gallery's own record of it; `pages`: whether it has any; `chosen`: the setting as the person left it;
 * `asked`: with a download (undefined: reading). */
export function qualityFor(setting: Setting, { marked, pages, chosen, asked, download = false }: { marked?: unknown; pages: boolean; chosen?: unknown; asked?: unknown; download?: boolean }): Quality {
  const ids = (setting.options ?? []).map((o) => (typeof o === 'string' ? o : o.id));
  const one = (value: unknown) => (ids.includes(value as string) ? value as string : undefined);
  const reader = one(setting.default) ?? ids[0]!, held = pages ? one(marked) ?? reader : null, standing = one(chosen) ?? reader;
  return { reader, held, standing, use: download ? one(asked) ?? one(chosen) ?? held ?? reader : held ?? standing };
}
