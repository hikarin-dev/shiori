// Detect animation before making a still copy. A file's type can be
// missing or wrong. Only walk container boundaries, never pixel data.
function inspect(b) {
  if (b[0] === 0xff) return '';
  const tag = (p, s) => b[p] === s.charCodeAt(0) && b[p + 1] === s.charCodeAt(1)
    && b[p + 2] === s.charCodeAt(2) && b[p + 3] === s.charCodeAt(3);
  if (tag(0, 'RIFF')) return tag(8, 'WEBP') && tag(12, 'VP8X') && (b[20] & 2) ? 'image/webp' : '';
  if (tag(0, 'GIF8')) return gif(b);
  if (b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71) return png(b);
  if (tag(4, 'ftyp')) {
    const end = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
    for (let p = 8; p + 4 <= Math.min(end, b.length); p += 4) {
      if (p !== 12 && tag(p, 'avis')) return 'image/avif';
    }
  }
  return '';
}

// Each yield requests a new window starting at this relative offset.
// Skip large PNG profiles and stop at the second GIF descriptor even
// when the file contains hundreds of frames.
function* gif(b) {
  const table = flags => flags & 128 ? 6 << (flags & 7) : 0;
  let p = 13 + table(b[10]), seen = false;
  for (;;) {
    if (p >= b.length) { b = yield p; p = 0; }
    if (b[p] === 0x2c) {
      if (seen) return 'image/gif';
      seen = true;
      if (p + 10 > b.length) { b = yield p; p = 0; }
      p += 11 + table(b[p + 9]); // descriptor, local palette and code size
    } else if (b[p] === 0x21) p += 2; // extension and label
    else return '';
    for (;;) {
      if (p >= b.length) { b = yield p; p = 0; }
      const size = b[p++];
      if (!size) break;
      p += size;
    }
  }
}

function* png(b) {
  let p = 8;
  for (;;) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (; p + 12 <= b.length; p += 12 + v.getUint32(p)) {
      const tag = v.getUint32(p + 4);
      if (tag === 0x49444154 || tag === 0x49454e44) return ''; // IDAT or IEND
      if (tag === 0x6163544c && v.getUint32(p) === 8) return v.getUint32(p + 8) > 1 ? 'image/png' : ''; // acTL
    }
    b = yield p;
    p = 0;
  }
}

// null means the prefix ended before we could tell.
export function animationType(b) {
  const scan = inspect(b);
  if (typeof scan === 'string') return scan;
  const step = scan.next();
  return step.done ? step.value : null;
}

export async function pageAnimation(file, header) {
  let b = file.data || header || new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const scan = inspect(b);
  if (typeof scan === 'string') return scan;
  let offset = 0;
  for (let step = scan.next(); ; step = scan.next(b)) {
    if (step.done) return step.value;
    if (offset + b.length >= file.size) return '';
    offset += step.value;
    if (offset >= file.size) return '';
    b = new Uint8Array(await file.slice(offset, offset + 65536).arrayBuffer());
  }
}
