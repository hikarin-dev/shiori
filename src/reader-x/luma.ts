// Limited-range I420 with both chroma planes exactly neutral has one
// brightness value per source pixel. Expand video black/white to sRGB.
// Any coloured sample, including a single pixel of a colour plate, keeps
// the ordinary colour path. Only tightly packed, even-sized planes enter.
const grey = Uint8ClampedArray.from({ length: 256 }, (_, y) => (y - 16) * 255 / 219);
export function greyPlane(data: Uint8Array, pixels: number): Uint8Array | null {
  if (pixels <= 0 || pixels % 4 || data.byteOffset % 4 || data.byteLength !== pixels * 1.5) return null;
  const words = new Uint32Array(data.buffer, data.byteOffset + pixels, Math.floor(pixels / 8));
  for (let k = 0; k < words.length; k++) if (words[k] !== 0x80808080) return null;
  for (let k = pixels + words.byteLength; k < data.length; k++) if (data[k] !== 128) return null;
  for (let k = 0; k < pixels; k++) data[k] = grey[data[k]];
  return data.subarray(0, pixels);
}
