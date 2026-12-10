// pictures.ts — what a picture is, read from its bytes (L4.1), and whether it came whole (L4.2). Never from
// its address or from the header the site sent: a page of markup served with a picture's status is caught here.
import { headerSize } from '../../app/js/page-size.js';
import { SourceError } from './errors.ts';
import type { PictureAnswer } from './types.ts';

export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/jxl'] as const;
export type PictureType = typeof PICTURE_TYPES[number];
export const EXT: Record<PictureType, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/jxl': 'jxl',
};

const is = (d: Uint8Array, at: number, text: string) => [...text].every((c, i) => d[at + i] === c.charCodeAt(0));
const u32be = (d: Uint8Array, at: number) => ((d[at]! << 24) >>> 0) + (d[at + 1]! << 16) + (d[at + 2]! << 8) + d[at + 3]!;
const u32le = (d: Uint8Array, at: number) => d[at]! + (d[at + 1]! << 8) + (d[at + 2]! << 16) + ((d[at + 3]! << 24) >>> 0);

/** A picture's type by its first bytes, or null: these bytes are no picture the library stores. */
export function pictureType(d: Uint8Array): PictureType | null {
  if (d.length < 12) return null;
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return 'image/jpeg';
  if (is(d, 0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (is(d, 0, 'GIF87a') || is(d, 0, 'GIF89a')) return 'image/gif';
  if (is(d, 0, 'RIFF') && is(d, 8, 'WEBP')) return 'image/webp';
  if (is(d, 4, 'ftyp') && (is(d, 8, 'avif') || is(d, 8, 'avis'))) return 'image/avif';
  if ((d[0] === 0xff && d[1] === 0x0a) || (u32be(d, 0) === 12 && is(d, 4, 'JXL '))) return 'image/jxl';
  return null;
}

/** Whether a picture ends the way its format ends: one cut short doesn't. */
export function endsWhole(d: Uint8Array, type: PictureType): boolean {
  const n = d.length;
  switch (type) {
    case 'image/jpeg': {
      // The end-of-image marker, with nothing after it but padding some encoders leave.
      let end = n;
      while (end > 2 && (d[end - 1] === 0x00 || d[end - 1] === 0x0a || d[end - 1] === 0x0d)) end--;
      return end >= 4 && d[end - 2] === 0xff && d[end - 1] === 0xd9;
    }
    case 'image/png': return n >= 20 && u32be(d, n - 12) === 0 && is(d, n - 8, 'IEND');
    case 'image/gif': return d[n - 1] === 0x3b;
    case 'image/webp': { const said = u32le(d, 4) + 8; return said === n || said + 1 === n; }   // an odd length is padded
    case 'image/avif': {
      // Its boxes, one after another, end where the file ends.
      let at = 0;
      while (at + 8 <= n) {
        let size = u32be(d, at);
        if (size === 1) size = at + 16 <= n ? u32be(d, at + 8) * 2 ** 32 + u32be(d, at + 12) : 0;
        if (size === 0) return true;   // "to the end of the file"
        if (size < 8) return false;
        at += size;
      }
      return at === n;
    }
    case 'image/jxl': return true;   // never stored (S6.3), so never checked
  }
}

/**
 * A transfer's bytes as a picture: typed by its bytes, measured from its header, and checked whole against
 * the length the answer gave and the way its format ends. Bytes that are no picture mean the site answered
 * something else in a picture's place ('changed'); a picture cut short is a failed transfer ('unavailable',
 * which the gate tries again).
 */
export function readPicture(bytes: ArrayBuffer, headers: Record<string, string>, took: number): PictureAnswer {
  const d = new Uint8Array(bytes);
  const type = pictureType(d);
  if (!type) throw new SourceError('changed', 'the site answered something that is no picture');
  const said = headers['content-length'];
  if (said !== undefined && !headers['content-encoding'] && Number(said) !== d.length) throw new SourceError('unavailable', 'the picture was cut short');
  if (!endsWhole(d, type)) throw new SourceError('unavailable', 'the picture was cut short');
  const size = headerSize(d);
  if (!size) throw new SourceError('changed', 'the picture\'s size can\'t be read');
  return { bytes, type, width: size.w, height: size.h, took, headers };
}
