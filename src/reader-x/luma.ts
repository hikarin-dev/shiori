// Limited-range I420 with both chroma planes exactly neutral has one
// brightness value per source pixel. Expand video black/white to sRGB.
// Any coloured sample, including a single pixel of a colour plate, keeps
// the ordinary colour path. Each chroma plane rounds up independently.
// Two independent byte conversions per lookup, in place. Build the 128 KiB
// table only for workers that actually see a neutral page.
let pairs: Uint16Array | undefined;
function greyPairs() {
  const grey = Uint8ClampedArray.from({ length: 256 }, (_, y) => (y - 16) * 255 / 219);
  const table = new Uint16Array(65536);
  for (let k = 0; k < table.length; k++) table[k] = grey[k & 255] | (grey[k >>> 8] << 8);
  return table;
}
export function greyPlane(data: Uint8Array, w: number, h: number): Uint8Array | null {
  const pixels = w * h, chroma = Math.ceil(w / 2) * Math.ceil(h / 2);
  if (w <= 0 || h <= 0 || data.byteOffset % 4 || data.byteLength !== pixels + 2 * chroma) return null;
  // The first chroma sample may share a word with the last luma sample.
  const words = new Uint32Array(data.buffer, data.byteOffset, Math.floor(data.length / 4));
  const first = Math.ceil(pixels / 4);
  for (let k = pixels; k < Math.min(first * 4, data.length); k++) if (data[k] !== 128) return null;
  for (let k = first; k < words.length; k++) if (words[k] !== 0x80808080) return null;
  for (let k = Math.max(pixels, words.byteLength); k < data.length; k++) if (data[k] !== 128) return null;
  const table = pairs ??= greyPairs();
  const end = Math.floor(pixels / 4);
  for (let k = 0; k < end; k++) {
    const word = words[k];
    words[k] = table[word & 65535] | (table[word >>> 16] << 16);
  }
  for (let k = end * 4; k < pixels; k++) data[k] = table[data[k]] & 255;
  return data.subarray(0, pixels);
}

// After a browser resize the pixels are already in display range. Keep
// the exact red channel only when every pixel is opaque and neutral. A
// separate small buffer lets the decoder release the full RGBA allocation.
export function greyRgba(data: Uint8Array): Uint8Array | null {
  if (!data.length || data.length % 4 || data.byteOffset % 4) return null;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const neutral = (pixel: number) => pixel === 0xff000000 + 0x010101 * (pixel & 255);
  for (let i = 0; i < pixels.length; i += 4093) if (!neutral(pixels[i])) return null;
  const grey = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i];
    if (!neutral(pixel)) return null;
    grey[i] = pixel;
  }
  return grey;
}

const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

// A high-quality resize can round green differently even on a grey
// scan. When red and blue still match everywhere, RG8 reconstructs the
// resized pixels exactly, including after bilinear filtering.
export function pairedRgba(data: Uint8Array): Uint8Array | null {
  if (!data.length || data.length % 4) return null;
  // A DataView also accepts an unaligned slice. In little-endian order
  // alpha is the high byte and the low half is exactly the RG pair.
  const pixels = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const fits = (p: number) => p >= 0xff000000 && ((p ^ (p >>> 16)) & 255) === 0;
  for (let i = 0; i < data.length; i += 4093 * 4) if (!fits(pixels.getUint32(i, true))) return null;
  // A typed store keeps the low two bytes directly on little-endian
  // machines. Keep the byte order explicit on other architectures.
  const rg = new Uint16Array(data.length / 4);
  for (let i = 0; i < rg.length; i++) {
    const pixel = pixels.getUint32(4 * i, true);
    if (!fits(pixel)) return null;
    rg[i] = littleEndian ? pixel : (pixel << 8) | ((pixel >>> 8) & 255);
  }
  return new Uint8Array(rg.buffer);
}

// Colour-managed greys can have slightly different R, G and B values.
// Use red as an index only if it determines the exact opaque sRGB colour
// everywhere. Store the 256 RGBA entries in an extra row of the texture.
export function indexedRgba(data: Uint8Array, width: number): Uint8Array | null {
  if (width < 1024 || !data.length || data.length % (4 * width) || data.byteOffset % 4) return null;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const palette = new Uint32Array(256);
  // Reject ordinary colour pictures before allocating the index plane.
  for (let i = 0; i < pixels.length; i += 4093) {
    const r = data[i * 4], colour = pixels[i];
    if (data[i * 4 + 3] !== 255 || (palette[r] && palette[r] !== colour)) return null;
    palette[r] = colour;
  }
  const indices = new Uint8Array(pixels.length + width);
  for (let i = 0; i < pixels.length; i++) {
    const r = data[i * 4], colour = pixels[i], known = palette[r];
    // Matching the entire stored word also verifies alpha. Only a new
    // entry needs a separate opacity check and a palette write.
    if (!known) {
      if (data[i * 4 + 3] !== 255) return null;
      palette[r] = colour;
    } else if (known !== colour) return null;
    indices[i] = r;
  }
  indices.set(new Uint8Array(palette.buffer), pixels.length);
  return indices;
}
