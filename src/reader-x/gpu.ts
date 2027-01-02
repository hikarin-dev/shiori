// reader-x/gpu.ts — engine X's ways to draw, behind one face: WebGPU, else WebGL2, else (no GPU) a 2D canvas.
// Each takes a decoded page (a VideoFrame or an ImageBitmap) once, makes it the size it is shown (the GPU's ways
// with a Lanczos-3 filter in two passes, across then down: the quality the browser's own "high" resize has, done
// on the GPU), and keeps only that; and draws a frame of quads: pages, and the placeholder colour where a page
// has no picture yet, each page's text over it in the same pass (glyphs.ts). Runs in the render thread
// (render-thread.ts): a worker's OffscreenCanvas, or the page's own canvas.
import { ATLAS, STORE_FIRST, NB, MARGIN, VERT } from './glyphs';

// w and h cover the entire page, even for a strip prefetch of the first screen.
export type Tex = { w: number; h: number; bytes: number; handle: unknown; of?: string; topRows?: number; indexed?: boolean; paired?: boolean; mono?: boolean; animation?: string };
// glyphs: the page's text, [first, count) of the frame's glyph instances, drawn over it and cut to it; over: what goes
// between the page and its text (a study layer's pictures and cards), cut to it as well
export type Quad = { x: number; y: number; w: number; h: number; tex: Tex | null; fill?: number[]; glyphs?: [number, number]; runs?: [number, number, number][]; over?: Over[] };
// A picture over a page (its part of the page, its own alpha), or a card (text set on a card): in device px, the
// card's look [corner radius, fill r g b a, ring width, ring r g b a, shadow's drop, blur, its r g b a]
// or a line (a study balloon's shape hovered: a segment of its outline, dashed): [x0, y0, x1, y1, half its width,
// dash on, dash off (0: whole), where the pattern is at its start, r g b a], device px
export type Over = { x: number; y: number; w: number; h: number; tex?: Tex; card?: number[]; line?: number[] };
// A glyph instance, GLYPH_F floats: 'gpu' backends, [x, y of the cell's top left, its across (x, y), its down (x, y),
// its corners' atlas u v (a bitmap) or ems (its curves), colour r g b a (dimmed), px an em, how (0 a bitmap, 1 its
// curves filled, 2 its outline), its curves' place in the store, the outline's half width in ems, 0, 0]; 'fill' (the
// 2D canvas), [key's index, pen x, y, px a REF px, turn, x scale, r g b a, px grown, …]. A page's outlines come before
// its glyphs.
export const GLYPH_F = 20;
export interface Backend {
  kind: 'webgpu' | 'webgl2' | 'canvas2d';
  maxDim: number;
  adapter?: string;   // the GPU's maker and family, where the browser tells (stats for nerds)
  resize(w: number, h: number): void;
  // `src` decoded at sw×sh, kept at dw×dh. Throws when the GPU has no room (the caller shrinks its budget). alpha: a
  // picture with see-through parts (an Over's), kept as it is (never as one grey channel)
  upload(src: unknown, sw: number, sh: number, dw: number, dh: number, alpha?: boolean): Promise<Tex> | Tex;
  sync?: boolean;   // (its uploads are done when upload returns: the worker uploads in the frame, before drawing)
  // How it draws text: 'gpu', glyphs by their curves (the store: storeSize float4s, filled by storePut) or as bitmaps
  // (the atlas: atlasSize², one byte a texel, filled by atlasPut); 'fill', each glyph drawn by the canvas from its face
  // (`keys`, the instances' glyphs)
  text: 'gpu' | 'fill';
  readonly atlasSize: number;
  atlasMost: number;   // (the largest side the device allows)
  resizeAtlas(side: number, rows?: [number, number, number][]): boolean;   // source y, destination y, height
  atlasPut(x: number, y: number, w: number, h: number, data: Uint8Array): void;
  storeSize: number;
  storePut(at: number, data: Float32Array): void;
  storeResize(n: number): void;   // (made n float4s, empty: the caller puts its curves in again)
  updateFrame(t: Tex, frame: VideoFrame | ImageBitmap): void;
  free(t: Tex): void;
  draw(ground: number[], card: number[], quads: Quad[], dim: number, glyphs: Float32Array, keys: string[] | null): void;
  // Called once if the device is lost (with the browser's reason), the backend is dead after it.
  onLost(fn: (why: string) => void): void;
  // A GPU error no call caught (WebGPU's uncapturederror): told, as the reason for a loss may lie there.
  onError?(fn: (why: string) => void): void;
  // Called when a page kept turns out grey and is kept in a quarter of the memory: the bytes given back.
  onSaved?(fn: (t: Tex, bytes: number) => void): void;
  destroy(): void;
  // (tests) the device or context lost on purpose
  loseForTest?(): void;
}

const LANCZOS_WGSL = /* wgsl */ `
struct R { src: vec2f, dir: vec2f, scale: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[i], 0, 1);
}
fn lz(x: f32) -> f32 {
  let a = abs(x);
  if (a < 1e-5) { return 1.0; }
  if (a >= 3.0) { return 0.0; }
  let px = 3.14159265 * x;
  return 3.0 * sin(px) * sin(px / 3.0) / (px * px);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let horiz = r.dir.x > 0.5;
  let along = select(p.y, p.x, horiz);
  let c = along * r.scale - 0.5;
  let f = 1.0 / max(r.scale, 1.0);
  let sup = 3.0 * max(r.scale, 1.0);
  let lo = i32(floor(c - sup)) + 1;
  let hi = i32(floor(c + sup));
  let n = i32(select(r.src.y, r.src.x, horiz));
  var acc = vec4f(0.0);
  var ws = 0.0;
  for (var i = lo; i <= hi; i++) {
    let w = lz((f32(i) - c) * f);
    let ii = clamp(i, 0, n - 1);
    let at = select(vec2i(i32(p.x), ii), vec2i(ii, i32(p.y)), horiz);
    acc += w * textureLoad(t, at, 0);
    ws += w;
  }
  return vec4f((acc / ws).rgb, 1.0);
}`;

const DRAW_WGSL = /* wgsl */ `
struct Q { rect: vec4f, color: vec4f, mode: vec4f, pad: vec4f };
@group(0) @binding(0) var<uniform> q: Q;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
struct VO { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let c = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  let k = c[i];
  var o: VO;
  o.p = vec4f(mix(q.rect.x, q.rect.z, k.x), mix(q.rect.y, q.rect.w, k.y), 0.0, 1.0);
  o.uv = k;
  return o;
}
fn chroma(p: vec2f, dims: vec2f) -> f32 {
  // Centre a gather between samples, then interpolate in source coordinates.
  let texels = textureGather(0, t, s, (floor(p) + 1.0) / dims);
  let f = fract(p);
  return mix(mix(texels.w, texels.z, f.x), mix(texels.x, texels.y, f.x), f.y);
}
fn planePixel(p: vec2f, size: vec2f, dims: vec2f) -> vec3f {
  let xy = clamp(p, vec2f(0.0), size - 1.0);
  let y = textureLoad(t, vec2i(xy), 0).r;
  if (q.mode.z < 1.5) { return vec3f(y); }
  if (q.mode.z > 2.5) {
    // Indexed sRGB. The red sample selects a colour in the last row.
    let entry = vec2i(i32(round(y * 255.0)) * 4, i32(size.y));
    return vec3f(y, textureLoad(t, entry + vec2i(1, 0), 0).r, textureLoad(t, entry + vec2i(2, 0), 0).r);
  }
  // Limited-range BT.601 I420. Y sits above U and V, which occupy
  // the left and right halves of the last third of the texture.
  let chromaSize = ceil(size * 0.5);
  let uvAt = clamp((xy + 0.5) * 0.5 - 0.5, vec2f(0.0), chromaSize - 1.0) + vec2f(0.0, size.y);
  let u = chroma(uvAt, dims);
  let v = chroma(uvAt + vec2f(chromaSize.x, 0.0), dims);
  let luma = (y * 255.0 - 16.0) / 219.0;
  let cb = (u * 255.0 - 128.0) / 224.0;
  let cr = (v * 255.0 - 128.0) / 224.0;
  let rgb = vec3f(luma + 1.402 * cr, luma - 0.344136 * cb - 0.714136 * cr, luma + 1.772 * cb);
  return round(saturate(rgb) * 255.0) / 255.0;
}
fn planeSample(uv: vec2f) -> vec3f {
  let dims = vec2f(textureDimensions(t));
  // The chroma planes need one extra column for odd-width luma.
  // Use the logical width and the number of resident luma rows.
  let rows = select(floor(dims.y * (2.0 / 3.0)), dims.y - 1.0, q.mode.z > 2.5);
  let size = vec2f(q.pad.y, select(rows, dims.y, q.mode.z < 1.5));
  // Filter in page coordinates. Hardware linear filtering can round
  // differently on a shorter texture, even with identical visible rows.
  let p = uv * vec2f(size.x, q.pad.x);
  if (q.mode.w > 0.5) { return planePixel(floor(p), size, dims); }
  // Match filtering an RGBA texture. Interpolating YUV first makes
  // saturated colours bleed at edges when the page is magnified.
  let a = floor(p - 0.5);
  let f = fract(p - 0.5);
  let top = mix(planePixel(a, size, dims), planePixel(a + vec2f(1, 0), size, dims), f.x);
  let bottom = mix(planePixel(a + vec2f(0, 1), size, dims), planePixel(a + vec2f(1, 1), size, dims), f.x);
  return mix(top, bottom, f.y);
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  if (q.mode.z > 0.5) { return vec4f(planeSample(v.uv) * q.mode.y, 1.0); }
  let c = textureSampleLevel(t, s, vec2f(v.uv.x, v.uv.y * q.pad.z), 0.0);
  let pic = vec4f(select(c.rgb, c.rgr, q.mode.z < 0.0) * q.mode.y, 1.0);
  return select(pic, vec4f(q.color.rgb * q.mode.y, 1.0), q.mode.x > 0.5);
}`;

const STRIDE = 256, MAX_QUADS = 1024;

// A glyph: its cell, made of the instance's corner and axes. A bitmap: its coverage read from the atlas, 1:1 (on whole
// px, each pixel its own texel, fetched: nothing of a neighbour in the atlas can show at its edge). Its
// curves (glyphs.ts packCurves, from the store): covered by the crossings of the rays across and down from the pixel's
// centre, each by how far past it, within a px (the Slug method, its root codes 0x2E74); its outline, and a bold
// synthesized (half a 32nd of the size wide, a 24th at 9 px, as Skia strokes it), by the exact distance to its curves
// (Quilez's, a cubic's roots), within a px.
const SLUG = (lang: 'wgsl' | 'glsl') => {
  const w = lang === 'wgsl';
  const V2 = w ? 'vec2f' : 'vec2', V4 = w ? 'vec4f' : 'vec4', F = w ? 'f32' : 'float', U = w ? 'u32' : 'uint';
  const fn = (r: string, name: string, args: string) => (w ? `fn ${name}(${args.replace(/(\w+) (\w+)(,|$)/g, '$2: $1$3')}) -> ${r}` : `${r} ${name}(${args})`);
  const let_ = w ? 'let' : '', var_ = (t: string) => (w ? 'var' : t);
  const D = (i: string) => (w ? `D[${i}]` : `texelFetch(u_d, ivec2(int((${i}) & 2047u), int((${i}) >> 11u)), 0)`);
  const T = (t: string) => (w ? `${let_}` : t);
  return `
${fn(U, 'rcode', `${F} a, ${F} b, ${F} c`)} { return (0x2E74u >> ((${w ? 'select(0u, 1u, a > 0.0) + select(0u, 2u, b > 0.0) + select(0u, 4u, c > 0.0)' : '(a > 0.0 ? 1u : 0u) + (b > 0.0 ? 2u : 0u) + (c > 0.0 ? 4u : 0u)'}) * 2u)) & 3u; }
${fn(V2, 'ray', `${V2} p1, ${V2} p2, ${V2} p3, ${F} ppe`)} {
  ${T(V2)} a = p1 - 2.0 * p2 + p3; ${T(V2)} b = p1 - p2;
  ${var_(V2)} t = ${V2}(p1.y / (2.0 * b.y));
  if (abs(a.y) > 1e-7) { ${T(F)} d = sqrt(max(b.y * b.y - a.y * p1.y, 0.0)); t = ${V2}(b.y - d, b.y + d) / a.y; }
  return ((a.x * t - 2.0 * b.x) * t + p1.x) * ppe;
}
${fn(V2, 'band', `${U} base, ${U} k`)} { ${T(V4)} t = ${D('base + 2u + k / 2u')}; return ${w ? 'select(t.xy, t.zw, (k & 1u) == 1u)' : '((k & 1u) == 1u) ? t.zw : t.xy'}; }
${fn(U, 'idx', `${U} at, ${U} j`)} { ${T(V4)} t = ${D('at + j / 4u')}; return ${U}(t[${w ? 'j % 4u' : 'int(j % 4u)'}]); }
${fn(F, 'fillCov', `${V2} em, ${F} ppe, ${U} base`)} {
  ${T(V4)} h = ${D('base')}; ${T(V4)} m = ${D('base + 1u')}; ${T(U)} ix = base + ${U}(m.x); ${T(U)} cv = base + ${U}(m.y);
  ${T(V2)} bf = clamp(floor((em - h.xy) / max(h.zw - h.xy, ${V2}(1e-6)) * ${F}(${NB})), ${V2}(0.0), ${V2}(${NB - 1}.0));
  ${var_(F)} xc = 0.0; ${var_(F)} xw = 0.0; ${var_(F)} yc = 0.0; ${var_(F)} yw = 0.0;
  ${T(V2)} hb = band(base, ${U}(bf.y));
  for (${var_(U)} j = 0u; j < ${U}(hb.y); j++) {
    ${T(U)} c = idx(ix, ${U}(hb.x) + j); ${T(V4)} q = ${D('cv + 2u * c')}; ${T(V4)} e = ${D('cv + 2u * c + 1u')};
    ${T(V2)} p1 = q.xy - em; ${T(V2)} p2 = q.zw - em; ${T(V2)} p3 = e.xy - em;
    ${T(U)} k = rcode(p1.y, p2.y, p3.y);
    if (k != 0u) {
      ${T(V2)} r = ray(p1, p2, p3, ppe);
      if ((k & 1u) != 0u) { xc += clamp(r.x + 0.5, 0.0, 1.0); xw = max(xw, clamp(1.0 - abs(r.x) * 2.0, 0.0, 1.0)); }
      if (k > 1u) { xc -= clamp(r.y + 0.5, 0.0, 1.0); xw = max(xw, clamp(1.0 - abs(r.y) * 2.0, 0.0, 1.0)); }
    }
  }
  ${T(V2)} vb = band(base, ${NB}u + ${U}(bf.x));
  for (${var_(U)} j = 0u; j < ${U}(vb.y); j++) {
    ${T(U)} c = idx(ix, ${U}(vb.x) + j); ${T(V4)} q = ${D('cv + 2u * c')}; ${T(V4)} e = ${D('cv + 2u * c + 1u')};
    ${T(V2)} p1 = (q.xy - em).yx; ${T(V2)} p2 = (q.zw - em).yx; ${T(V2)} p3 = (e.xy - em).yx;
    ${T(U)} k = rcode(p1.y, p2.y, p3.y);
    if (k != 0u) {
      ${T(V2)} r = ray(p1, p2, p3, ppe);
      if ((k & 1u) != 0u) { yc -= clamp(r.x + 0.5, 0.0, 1.0); yw = max(yw, clamp(1.0 - abs(r.x) * 2.0, 0.0, 1.0)); }
      if (k > 1u) { yc += clamp(r.y + 0.5, 0.0, 1.0); yw = max(yw, clamp(1.0 - abs(r.y) * 2.0, 0.0, 1.0)); }
    }
  }
  return clamp(max(abs(xc * xw + yc * yw) / max(xw + yw, 1.0 / 65536.0), min(abs(xc), abs(yc))), 0.0, 1.0);
}
${fn(F, 'dot2', `${V2} v`)} { return dot(v, v); }
${fn(F, 'bez', `${V2} p, ${V2} A, ${V2} B, ${V2} C`)} {
  ${T(V2)} a = B - A; ${T(V2)} b = A - 2.0 * B + C; ${T(V2)} c = a * 2.0; ${T(V2)} d = A - p;
  ${T(F)} bb = dot(b, b);
  if (bb < 1e-12) { ${T(V2)} e = C - A; ${T(F)} t = clamp(dot(p - A, e) / max(dot(e, e), 1e-12), 0.0, 1.0); return dot2(A + e * t - p); }
  ${T(F)} kk = 1.0 / bb; ${T(F)} kx = kk * dot(a, b); ${T(F)} ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0; ${T(F)} kz = kk * dot(d, a);
  ${T(F)} pp = ky - kx * kx; ${T(F)} p3 = pp * pp * pp; ${T(F)} q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  ${var_(F)} h = q * q + 4.0 * p3;
  if (h >= 0.0) {
    h = sqrt(h); ${T(V2)} x = (${V2}(h, -h) - q) / 2.0; ${T(V2)} uv = sign(x) * pow(abs(x), ${V2}(1.0 / 3.0));
    ${T(F)} t = clamp(uv.x + uv.y - kx, 0.0, 1.0); return dot2(d + (c + b * t) * t);
  }
  ${T(F)} z = sqrt(-pp); ${T(F)} v = acos(clamp(q / (pp * z * 2.0), -1.0, 1.0)) / 3.0; ${T(F)} m = cos(v); ${T(F)} n = sin(v) * 1.732050808;
  ${T(V2)} t = clamp(${V2}(m + m, -n - m) * z - kx, ${V2}(0.0), ${V2}(1.0));
  return min(dot2(d + (c + b * t.x) * t.x), dot2(d + (c + b * t.y) * t.y));
}
${fn(F, 'dist', `${V2} em, ${U} base, ${F} reach`)} {
  ${T(V4)} h = ${D('base')}; ${T(V4)} m = ${D('base + 1u')}; ${T(U)} ix = base + ${U}(m.x); ${T(U)} cv = base + ${U}(m.y);
  ${var_(F)} d2 = 1e9;
  if (reach <= ${MARGIN.toFixed(2)}) {
    ${T(F)} bf = clamp(floor((em.y - h.y) / max(h.w - h.y, 1e-6) * ${F}(${NB})), 0.0, ${NB - 1}.0);
    ${T(V2)} hb = band(base, ${U}(bf));
    for (${var_(U)} j = 0u; j < ${U}(hb.y); j++) { ${T(U)} c = idx(ix, ${U}(hb.x) + j); ${T(V4)} q = ${D('cv + 2u * c')}; ${T(V4)} e = ${D('cv + 2u * c + 1u')}; d2 = min(d2, bez(em, q.xy, q.zw, e.xy)); }
  } else {
    for (${var_(U)} c = 0u; c < ${U}(m.w); c++) { ${T(V4)} q = ${D('cv + 2u * c')}; ${T(V4)} e = ${D('cv + 2u * c + 1u')}; d2 = min(d2, bez(em, q.xy, q.zw, e.xy)); }
  }
  return sqrt(d2);
}
${fn(F, 'cover', `${V2} em, ${V4} p`)} {
  ${T(F)} ppe = p.x; ${T(U)} base = ${U}(p.z + 0.5);
  ${T(V4)} m = ${D('base + 1u')};
  ${T(F)} bold = m.z > 0.5 ? mix(1.0 / 48.0, 1.0 / 64.0, clamp((ppe - 9.0) / 27.0, 0.0, 1.0)) : 0.0;
  if (p.y > 1.5) { ${T(F)} r = p.w + bold; return clamp((r - dist(em, base, r + 1.0 / ppe)) * ppe + 0.5, 0.0, 1.0); }
  ${var_(F)} a = fillCov(em, ppe, base);
  if (a > 0.0) { a = min(1.0, a + 0.1 * clamp((40.0 - ppe) / 8.0, 0.0, 1.0)); }   // (its edge darkened a tenth under 32 px, to none at 40: the DOM's ink, hinted, within 2 %)
  if (bold > 0.0) { a = max(a, clamp((bold - dist(em, base, bold + 1.0 / ppe)) * ppe + 0.5, 0.0, 1.0)); }
  return a;
}`.replace(/m\.z > 0\.5 \? (.*?) : 0\.0;/g, w ? 'select(0.0, $1, m.z > 0.5);' : '$&');
};
const GLYPH_WGSL = /* wgsl */ `
struct U { size: vec2f, pad: vec2f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> D: array<vec4f>;
struct I { @location(0) o: vec2f, @location(1) a: vec2f, @location(2) b: vec2f, @location(3) uv: vec4f, @location(4) c: vec4f, @location(5) p: vec4f };
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) c: vec4f, @location(2) @interpolate(flat) p: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, g: I) -> VO {
  let k = array<vec2f, 4>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(1, 1))[vi];
  let at = g.o + k.x * g.a + k.y * g.b;
  var o: VO;
  o.pos = vec4f(at.x / u.size.x * 2.0 - 1.0, 1.0 - at.y / u.size.y * 2.0, 0.0, 1.0);
  o.uv = mix(g.uv.xy, g.uv.zw, k);
  o.c = g.c; o.p = g.p;
  return o;
}
${SLUG('wgsl')}
// (a bitmap by subpixels (Quad lcd): three texels a pixel, red, green and blue, its pixel's middle on the green; drawn
// twice, the ground first let go by each channel's coverage, then the colour put in by it: the browser's own blend)
fn lcdCov(v: VO) -> vec3f {
  let t = vec2i(floor(v.uv * vec2f(textureDimensions(atlas))));
  return vec3f(textureLoad(atlas, t - vec2i(1, 0), 0).r, textureLoad(atlas, t, 0).r, textureLoad(atlas, t + vec2i(1, 0), 0).r) * v.c.a;
}
@fragment fn fsLcdOut(v: VO) -> @location(0) vec4f { return vec4f(lcdCov(v), 0.0); }
@fragment fn fsLcdIn(v: VO) -> @location(0) vec4f { return vec4f(v.c.rgb * lcdCov(v), 0.0); }
@fragment fn fs(v: VO) -> @location(0) vec4f {
  var a = 0.0;
  if (v.p.y < 0.5) { a = textureLoad(atlas, vec2i(floor(v.uv * vec2f(textureDimensions(atlas)))), 0).r; } else { a = cover(v.uv, v.p); }   // (a bitmap: its texel, never filtered)
  a = a * v.c.a;
  return vec4f(v.c.rgb * a, a);
}`;

// What goes over a page under its text (Over): a picture, its own alpha; or a card, a rounded box with a ring and a
// drop shadow outside it (as CSS's box-shadow: a Gaussian of half the blur), each by its distance from the box's edge.
const OVER_FS = /* wgsl */ `
fn rbox(p: vec2f, h: vec2f, r: f32) -> f32 { let d = abs(p) - h + vec2f(r); return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - r; }
fn erf(x: f32) -> f32 { let a = x * x; return sign(x) * sqrt(1.0 - exp(-a * (1.2732395 + 0.147 * a) / (1.0 + 0.147 * a))); }
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let c = textureSample(t, s, v.uv);
  let lit = q.mode.y;
  if (q.mode.x < 0.5) { return vec4f(c.rgb * lit * c.a, c.a); }
  if (q.mode.x > 1.5) {   // (a line: its distance from the segment's dashes, each dash's ends round)
    let ab = q.box.zw - q.box.xy; let L = max(length(ab), 1e-4); let d = ab / L; let rel = v.p.xy - q.box.xy;
    let t = dot(rel, d); let n = dot(rel, vec2f(-d.y, d.x));
    var best = 1e9;
    if (q.pad.y <= 0.0) { best = max(max(-t, t - L), 0.0); } else {
      let P = q.pad.y + q.pad.z; let k = floor((t + q.pad.w) / P);
      for (var j = -1.0; j < 1.5; j += 1.0) {
        let lo = max((k + j) * P - q.pad.w, 0.0); let hi = min((k + j) * P - q.pad.w + q.pad.y, L);
        if (hi >= lo) { best = min(best, max(max(lo - t, t - hi), 0.0)); }
      }
    }
    let a = clamp(q.pad.x - sqrt(best * best + n * n) + 0.5, 0.0, 1.0) * q.color.a;
    return vec4f(q.color.rgb * a * lit, a);
  }
  let hs = q.box.zw * 0.5;
  let at = v.p.xy - q.box.xy - hs;
  let r = min(q.pad.x, min(hs.x, hs.y));
  let inside = clamp(0.5 - rbox(at, hs, r), 0.0, 1.0);
  let sg = q.pad.w * 0.5;
  let ds = rbox(at - vec2f(0.0, q.pad.z), hs, r);
  let sc = select(clamp(0.5 - ds, 0.0, 1.0), 0.5 - 0.5 * erf(ds / (max(sg, 1e-3) * 1.4142136)), sg > 0.0) * q.shadow.a * (1.0 - inside);
  var o = vec4f(q.shadow.rgb * sc, sc);
  let rc = clamp(0.5 - rbox(at, hs + vec2f(q.pad.y), r + q.pad.y), 0.0, 1.0) * (1.0 - inside) * q.ring.a * step(0.001, q.pad.y);
  o = vec4f(q.ring.rgb * rc, rc) + o * (1.0 - rc);
  let fc = inside * q.color.a;
  o = vec4f(q.color.rgb * fc, fc) + o * (1.0 - fc);
  return vec4f(o.rgb * lit, o.a);
}`;
// The uniforms of an Over (its shader's Q: rect, color, mode, pad, box, ring, shadow), 28 floats from `at`
function overUniforms(out: Float32Array, at: number, o: Over, W: number, H: number, lit: number) {
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  const c = o.card, l = o.line;
  if (l) {   // (its segment's box, with room for its width)
    const m = l[4] + 1;
    out.set([(Math.min(l[0], l[2]) - m) / W * 2 - 1, 1 - (Math.min(l[1], l[3]) - m) / H * 2, (Math.max(l[0], l[2]) + m) / W * 2 - 1, 1 - (Math.max(l[1], l[3]) + m) / H * 2], at);
    out.set([l[8], l[9], l[10], l[11], 2, lit, 0, 0, l[4], l[5], l[6], l[7], l[0], l[1], l[2], l[3], 0, 0, 0, 0, 0, 0, 0, 0], at + 4);
    return;
  }
  if (c) { const m = c[10] + Math.abs(c[11]) * 1.5 + c[5] + 1; x0 -= m; y0 -= m; x1 += m; y1 += m; }   // (room for its ring and shadow)
  out.set([x0 / W * 2 - 1, 1 - y0 / H * 2, x1 / W * 2 - 1, 1 - y1 / H * 2], at);
  if (!c) { out.set([0, 0, 0, 0, 0, lit, 0, 0], at + 4); return; }
  out.set([c[1], c[2], c[3], c[4], 1, lit, 0, 0, c[0], c[5], c[10], c[11], o.x, o.y, o.w, o.h, c[6], c[7], c[8], c[9], c[12], c[13], c[14], c[15]], at + 4);
}

// Whether a page is grey: one flag set by any pixel whose channels differ (more than a step of rounding).
const GREY_WGSL = /* wgsl */ `
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> flag: atomic<u32>;
@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) id: vec3u) {
  let d = textureDimensions(t);
  if (id.x >= d.x || id.y >= d.y) { return; }
  let c = textureLoad(t, vec2i(id.xy), 0);
  if (max(abs(c.r - c.g), abs(c.g - c.b)) > 1.5 / 255.0) { atomicOr(&flag, 1u); }
}`;
// A grey page's one channel, copied from its colour texture.
const PACK_WGSL = /* wgsl */ `
@group(0) @binding(0) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[i], 0, 1);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(t, vec2i(p.xy), 0).g, 0, 0, 1); }`;

// ── WebGPU ──
// (why: told the reason it can't be had, for stats for nerds' Renderer row)
export async function webgpu(canvas: OffscreenCanvas | HTMLCanvasElement, { grey = true, atlas: side = ATLAS } = {}, why: (s: string) => void = () => {}): Promise<Backend | null> {
  const gpu = (navigator as unknown as { gpu?: any }).gpu;
  if (!gpu) { why('not in this browser'); return null; }
  let err = '';
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch((e: Error) => { err = e?.message || String(e); return null; });
  if (!adapter) { why(err ? `no adapter: ${err}` : 'no adapter'); return null; }
  const maxDim = Math.min(16384, adapter.limits.maxTextureDimension2D);
  const device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D: maxDim } }).catch((e: Error) => { err = e?.message || String(e); return null; });
  if (!device) { why(`no device: ${err || 'refused'}`); return null; }
  let ctx: any = null;
  try { ctx = canvas.getContext('webgpu'); } catch (e) { err = (e as Error)?.message || String(e); }
  if (!ctx) { device.destroy(); why(`no canvas context${err ? `: ${err}` : ' (the canvas has another)'}`); return null; }
  const format = gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const U = (globalThis as any).GPUBufferUsage, T = (globalThis as any).GPUTextureUsage, S = (globalThis as any).GPUShaderStage;

  const lzMod = device.createShaderModule({ code: LANCZOS_WGSL });
  const lzLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.FRAGMENT, buffer: { type: 'uniform' } },
    { binding: 1, visibility: S.FRAGMENT, texture: { sampleType: 'unfilterable-float' } }] });
  const lzPipe = (fmt: string) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [lzLayout] }),
    vertex: { module: lzMod, entryPoint: 'vs' }, fragment: { module: lzMod, entryPoint: 'fs', targets: [{ format: fmt }] }, primitive: { topology: 'triangle-list' } });
  const lzMid = lzPipe('rgba16float'), lzOut = lzPipe('rgba8unorm');
  const lzMidGrey = lzPipe('r16float'), lzOutGrey = lzPipe('r8unorm');
  const lzU = [0, 1].map(() => device.createBuffer({ size: 32, usage: U.UNIFORM | U.COPY_DST }));

  const drawMod = device.createShaderModule({ code: DRAW_WGSL });
  const drawLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.VERTEX | S.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 112 } },
    { binding: 1, visibility: S.FRAGMENT, texture: {} },
    { binding: 2, visibility: S.FRAGMENT, sampler: {} }] });
  const drawPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [drawLayout] }),
    vertex: { module: drawMod, entryPoint: 'vs' }, fragment: { module: drawMod, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
  // (what goes over a page: DRAW_WGSL's quad, its uniforms longer, blended)
  const overMod = device.createShaderModule({ code: DRAW_WGSL.replace('pad: vec4f };', 'pad: vec4f, box: vec4f, ring: vec4f, shadow: vec4f };').replace(/@fragment[\s\S]*$/, OVER_FS) });
  const overPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [drawLayout] }),
    vertex: { module: overMod, entryPoint: 'vs' }, primitive: { topology: 'triangle-list' },
    fragment: { module: overMod, entryPoint: 'fs', targets: [{ format, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] } });
  const quadU = device.createBuffer({ size: STRIDE * MAX_QUADS, usage: U.UNIFORM | U.COPY_DST });
  // the text: glyph instances over the atlas (bitmaps) and the store (curves), blended over the pages (premultiplied)
  let atlasSize = Math.min(side, maxDim);
  // A page can have hundreds of small bitmap glyphs. Coalesce neighbouring
  // writes on each atlas shelf before drawing or moving the shelf. Keep
  // the rows unpadded for writeTexture. A reused shelf must flush first.
  type Cell = { x: number; w: number; h: number; data: Uint8Array };
  const rowsPending = new Map<number, Cell[]>();
  let pendingBytes = 0;
  function flushCells() {
    for (const [y, row] of rowsPending) {
      const { x } = row[0], last = row[row.length - 1], w = last.x + last.w - x;
      let h = row[0].h, data = row[0].data;
      if (row.length > 1) {
        for (const c of row) h = Math.max(h, c.h);
        data = new Uint8Array(w * h);
        for (const c of row) for (let j = 0; j < c.h; j++) {
          data.set(c.data.subarray(j * c.w, (j + 1) * c.w), j * w + c.x - x);
        }
      }
      device.queue.writeTexture({ texture: atlas, origin: [x, y] }, data, { bytesPerRow: w }, [w, h]);
    }
    rowsPending.clear();
    pendingBytes = 0;
  }
  const atlasOf = (n: number) => device.createTexture({ size: [n, n], format: 'r8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST | T.COPY_SRC });
  let atlas = atlasOf(atlasSize);
  let store = device.createBuffer({ size: STORE_FIRST * 16, usage: U.STORAGE | U.COPY_DST }), storeN = STORE_FIRST;
  const glyphMod = device.createShaderModule({ code: GLYPH_WGSL });
  const f32 = (n: number) => `float32x${n}`;
  const glyphLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.VERTEX, buffer: { type: 'uniform' } },
    { binding: 1, visibility: S.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
    { binding: 3, visibility: S.FRAGMENT, buffer: { type: 'read-only-storage' } }] });
  const glyphPipeOf = (entryPoint: string, blend: any) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [glyphLayout] }),
    vertex: { module: glyphMod, entryPoint: 'vs', buffers: [{ arrayStride: GLYPH_F * 4, stepMode: 'instance', attributes: [
      { shaderLocation: 0, offset: 0, format: f32(2) }, { shaderLocation: 1, offset: 8, format: f32(2) }, { shaderLocation: 2, offset: 16, format: f32(2) },
      { shaderLocation: 3, offset: 24, format: f32(4) }, { shaderLocation: 4, offset: 40, format: f32(4) }, { shaderLocation: 5, offset: 56, format: f32(4) }] }] },
    fragment: { module: glyphMod, entryPoint, targets: [{ format, blend }] },
    primitive: { topology: 'triangle-strip' } });
  const keepAlpha = { srcFactor: 'zero', dstFactor: 'one' };
  const glyphPipe = glyphPipeOf('fs', { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } });
  // (small text by subpixels: the ground let go a channel at a time, then the colour put in)
  const lcdOutPipe = glyphPipeOf('fsLcdOut', { color: { srcFactor: 'zero', dstFactor: 'one-minus-src' }, alpha: keepAlpha });
  const lcdInPipe = glyphPipeOf('fsLcdIn', { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: keepAlpha });
  const glyphU = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST });
  let glyphBuf: any = null, glyphCap = 0, glyphGroup: any = null;
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const blank = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
  const groupFor = (view: any) => device.createBindGroup({ layout: drawLayout, entries: [
    { binding: 0, resource: { buffer: quadU, size: 112 } }, { binding: 1, resource: view }, { binding: 2, resource: sampler }] });
  const blankGroup = groupFor(blank.createView());
  const glyphGroupOf = () => device.createBindGroup({ layout: glyphLayout, entries: [
    { binding: 0, resource: { buffer: glyphU } }, { binding: 1, resource: atlas.createView() }, { binding: 3, resource: { buffer: store } }] });
  glyphGroup = glyphGroupOf();
  // grey pages: found by GREY_WGSL after a page is kept, then kept as one channel (r8unorm: a quarter)
  const greyMod = device.createShaderModule({ code: GREY_WGSL }), packMod = device.createShaderModule({ code: PACK_WGSL });
  const greyPipe = device.createComputePipeline({ layout: 'auto', compute: { module: greyMod, entryPoint: 'main' } });
  const packPipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: packMod, entryPoint: 'vs' },
    fragment: { module: packMod, entryPoint: 'fs', targets: [{ format: 'r8unorm' }] }, primitive: { topology: 'triangle-list' } });
  let savedFn: ((t: Tex, bytes: number) => void) | null = null;
  async function greyen(t: Tex) {
    // A strip upload can restore the logical page height while the read is pending.
    const h = t.handle as any, tex = h.tex, rows = tex.height;
    const flag = device.createBuffer({ size: 4, usage: U.STORAGE | U.COPY_SRC });
    const read = device.createBuffer({ size: 4, usage: U.MAP_READ | U.COPY_DST });
    const enc = device.createCommandEncoder();
    const c = enc.beginComputePass();
    c.setPipeline(greyPipe);
    c.setBindGroup(0, device.createBindGroup({ layout: greyPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView() }, { binding: 1, resource: { buffer: flag } }] }));
    c.dispatchWorkgroups(Math.ceil(t.w / 16), Math.ceil(rows / 16));
    c.end();
    enc.copyBufferToBuffer(flag, 0, read, 0, 4);
    device.queue.submit([enc.finish()]);
    try {
      await read.mapAsync(1);
      const colour = new Uint32Array(read.getMappedRange())[0];
      read.unmap();
      if (colour || dead || h.tex !== tex || h.gone) return;
      const r8 = device.createTexture({ size: [t.w, rows], format: 'r8unorm', usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
      const e2 = device.createCommandEncoder();
      const p = e2.beginRenderPass({ colorAttachments: [{ view: r8.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      p.setPipeline(packPipe);
      p.setBindGroup(0, device.createBindGroup({ layout: packPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView() }] }));
      p.draw(3); p.end();
      device.queue.submit([e2.finish()]);
      h.tex = r8; h.group = groupFor(r8.createView()); h.grey = true;
      tex.destroy();
      const before = t.bytes;
      t.bytes = t.w * rows;
      savedFn?.(t, before - t.bytes);
    } catch { /* lost or let go: nothing to keep */ } finally { flag.destroy(); read.destroy(); }
  }
  let lostFn: ((why: string) => void) | null = null, errFn: ((why: string) => void) | null = null, dead = false;
  device.lost.then((info: { reason?: string; message?: string }) => { if (!dead) { dead = true; lostFn?.(`${info?.reason || 'unknown'}${info?.message ? `: ${info.message}` : ''}`); } });
  device.addEventListener?.('uncapturederror', (e: any) => errFn?.(`${e.error?.constructor?.name || 'error'}: ${e.error?.message || ''}`));
  const quadData = new Float32Array(STRIDE / 4 * MAX_QUADS);
  const scratches: ({ w: number; h: number; format: string; tex: any } | null)[] = [null, null];
  const scratch = (k: number, w: number, h: number, format: string, usage: number) => {
    const s = scratches[k];
    if (s && s.w === w && s.h === h && s.format === format) return s.tex;
    s?.tex.destroy();
    const tex = device.createTexture({ size: [w, h], format, usage });
    scratches[k] = { w, h, format, tex };
    return tex;
  };
  // textures let go, kept for the next page of their size (pages of a gallery mostly share one)
  const POOL = 3, pool: { w: number; h: number; tex: any }[] = [];
  const take = (w: number, h: number) => { const k = pool.findIndex((p) => p.w === w && p.h === h); return k < 0 ? null : pool.splice(k, 1)[0].tex; };

  const pass = (enc: any, pipe: any, src: any, u: any, target: any) => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, device.createBindGroup({ layout: lzLayout, entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: src.createView() }] }));
    p.draw(3);
    p.end();
  };

  return {
    kind: 'webgpu', maxDim, adapter: [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' '),
    resize(w, h) { canvas.width = w; canvas.height = h; },
    async upload(src, sw, sh, dw, dh, alpha) {
      const { mono, i420, planeHeight = sh, indexed, rg, raw } = src as {
        mono?: Uint8Array; i420?: Uint8Array; planeHeight?: number; indexed?: Uint8Array; rg?: Uint8Array; raw?: Uint8Array;
      };
      const resized = dw !== sw || dh !== sh;
      if (rg && (resized || rg.length !== sw * sh * 2)) throw new Error('Invalid paired page');
      const cw = Math.ceil(sw / 2), ch = Math.ceil(sh / 2);
      const columns = i420 ? 2 * cw : dw;
      const rows = i420 ? dh + ch : indexed ? dh + 1 : dh;
      const chroma = cw * Math.ceil(planeHeight / 2);
      const packed = i420 || indexed;
      if (packed && (resized || columns > maxDim || rows > maxDim ||
          (i420 && ((planeHeight < sh || (planeHeight !== sh && sh % 2 !== 0)) ||
            i420.byteLength !== sw * planeHeight + 2 * chroma)) ||
          (indexed && (sw < 1024 || indexed.byteLength !== sw * rows)))) {
        throw new Error('Invalid full-size packed page');
      }
      device.pushErrorScope('out-of-memory');
      device.pushErrorScope('validation');
      const usage = T.TEXTURE_BINDING | T.RENDER_ATTACHMENT;
      // the decoded page and the pass between are scratch, kept while pages come at one size (the queue keeps
      // each use in order); a kept page's own texture comes from those let go at its size where there is one
      const format = mono || packed ? 'r8unorm' : rg ? 'rg8unorm' : 'rgba8unorm', channels = mono || packed ? 1 : rg ? 2 : 4;
      const kept = () => (channels === 4 && take(dw, dh)) || device.createTexture({ size: [columns, rows], format, usage: usage | T.COPY_DST });
      const full = resized ? scratch(0, sw, sh, format, usage | T.COPY_DST) : kept();
      const bytes = mono || indexed || rg || raw;
      if (i420) {
        // A prefetched strip region still points into the full decode. Use
        // the original plane offsets and send just the rows we need.
        const pixels = sw * planeHeight;
        device.queue.writeTexture({ texture: full }, i420, { bytesPerRow: sw }, [sw, sh]);
        for (let k = 0; k < 2; k++) {
          device.queue.writeTexture({ texture: full, origin: [k * cw, sh] }, i420,
            { offset: pixels + k * chroma, bytesPerRow: cw }, [cw, ch]);
        }
      } else if (bytes) device.queue.writeTexture({ texture: full }, bytes, { bytesPerRow: sw * channels }, [sw, indexed ? rows : sh]);
      else device.queue.copyExternalImageToTexture({ source: src }, { texture: full }, [sw, sh]);
      let out = full;
      if (resized) {
        const mid = scratch(1, dw, sh, mono ? 'r16float' : 'rgba16float', usage);
        out = kept();
        device.queue.writeBuffer(lzU[0], 0, new Float32Array([sw, sh, 1, 0, sw / dw, 0, 0, 0]));
        device.queue.writeBuffer(lzU[1], 0, new Float32Array([dw, sh, 0, 1, sh / dh, 0, 0, 0]));
        const enc = device.createCommandEncoder();
        pass(enc, mono ? lzMidGrey : lzMid, full, lzU[0], mid);
        pass(enc, mono ? lzOutGrey : lzOut, mid, lzU[1], out);
        device.queue.submit([enc.finish()]);
      }
      // Pop both nested scopes before yielding. Another upload can run while
      // the driver is reporting validation errors for this one.
      const [bad, oom] = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
      if (oom || bad) { out.destroy(); throw new Error(oom ? 'out-of-memory' : `gpu: ${bad.message}`); }
      const t: Tex = { w: dw, h: dh, bytes: columns * rows * channels, paired: !!rg, handle: { tex: out, group: groupFor(out.createView()), grey: !!mono, packed: indexed ? 3 : i420 ? 2 : rg ? -1 : 0 } };
      if (grey && !alpha && channels === 4) greyen(t);
      return t;
    },
    updateFrame(t, frame) {
      device.queue.copyExternalImageToTexture({ source: frame }, { texture: (t.handle as any).tex }, [t.w, t.h]);
    },
    free(t) {
      const h = t.handle as any;
      h.gone = true;
      if (!h.grey && !h.packed && pool.length < POOL) pool.push({ w: t.w, h: t.topRows || t.h, tex: h.tex }); else h.tex.destroy();
    },
    text: 'gpu', get atlasSize() { return atlasSize; }, atlasMost: maxDim, get storeSize() { return storeN; },
    resizeAtlas(n, rows = [[0, 0, atlasSize]]) {
      if (dead || n < atlasSize || n > maxDim) return false;
      flushCells();
      const next = atlasOf(n), enc = device.createCommandEncoder();
      for (const [src, dst, h] of rows) {
        enc.copyTextureToTexture({ texture: atlas, origin: [0, src] }, { texture: next, origin: [0, dst] }, [atlasSize, h]);
      }
      device.queue.submit([enc.finish()]);
      atlas.destroy(); atlas = next; atlasSize = n; glyphGroup = glyphGroupOf();
      return true;
    },
    storeResize(n) { if (dead) return; store.destroy(); store = device.createBuffer({ size: n * 16, usage: U.STORAGE | U.COPY_DST }); glyphGroup = glyphGroupOf(); storeN = n; },
    atlasPut(x, y, w, h, data) {
      if (dead) return;
      // A shelf can be split or merged on eviction. A new row starts at x=0.
      if (pendingBytes && (pendingBytes >= 256 * 1024 || x === 0)) flushCells();
      const row = rowsPending.get(y) || [];
      row.push({ x, w, h, data });
      rowsPending.set(y, row);
      pendingBytes += data.byteLength;
    },
    storePut(at, data) { if (!dead) device.queue.writeBuffer(store, at * 16, data.buffer, data.byteOffset, data.byteLength); },
    draw(ground, card, quads, dim, glyphs) {
      if (dead) return;
      if (pendingBytes) flushCells();
      const W = canvas.width, H = canvas.height, n = Math.min(MAX_QUADS, quads.length);
      for (let k = 0; k < n; k++) {
        const q = quads[k], o = k * STRIDE / 4;
        quadData[o] = q.x / W * 2 - 1; quadData[o + 1] = 1 - q.y / H * 2; quadData[o + 2] = (q.x + q.w) / W * 2 - 1; quadData[o + 3] = 1 - (q.y + q.h) / H * 2;
        const fill = q.fill ?? card;
        quadData[o + 4] = fill[0]; quadData[o + 5] = fill[1]; quadData[o + 6] = fill[2]; quadData[o + 7] = 1;
        const h = q.tex?.handle as any;
        quadData[o + 8] = q.tex ? 0 : 1; quadData[o + 9] = 1 - dim;
        quadData[o + 10] = h?.packed || (h?.grey ? 1 : 0);
        quadData[o + 11] = q.tex && q.w === q.tex.w && q.h === q.tex.h ? 1 : 0;
        quadData[o + 12] = q.tex?.h ?? 0;
        quadData[o + 13] = q.tex?.w ?? 0;
        quadData[o + 14] = q.tex?.topRows ? q.tex.h / q.tex.topRows : 1;
      }
      // (what goes over the pages: their slots after the pages', as many as there is room for)
      // An unusually detailed hover polygon must not displace a page's
      // pictures or text backgrounds, including those of later pages.
      let slots = n, remaining = 0;
      for (const q of quads) if (q.tex && q.over) for (const o of q.over) if (!o.line) remaining++;
      const overAt: number[][] = [];
      for (let k = 0; k < n; k++) {
        const at: number[] = [];
        for (const o of (quads[k].tex && quads[k].over) || []) {
          if (slots >= MAX_QUADS) break;
          if (o.line && slots + remaining >= MAX_QUADS) { at.push(-1); continue; }
          if (!o.line) remaining--;
          overUniforms(quadData, slots * STRIDE / 4, o, W, H, 1 - dim);
          at.push(slots++);
        }
        overAt.push(at);
      }
      if (slots) device.queue.writeBuffer(quadU, 0, quadData, 0, slots * STRIDE / 4);
      // the frame's glyphs, in a buffer kept (grown to the most a frame has had)
      const gl = glyphs.length;
      if (gl) {
        if (gl * 4 > glyphCap) { glyphBuf?.destroy(); glyphCap = Math.max(65536, 2 ** Math.ceil(Math.log2(gl * 4))); glyphBuf = device.createBuffer({ size: glyphCap, usage: U.VERTEX | U.COPY_DST }); }
        device.queue.writeBuffer(glyphBuf, 0, glyphs.buffer, glyphs.byteOffset, gl * 4);
        device.queue.writeBuffer(glyphU, 0, new Float32Array([W, H, 0, 0]));
      }
      const enc = device.createCommandEncoder();
      const p = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [ground[0], ground[1], ground[2], 1] }] });
      for (let k = 0; k < n; k++) {
        const q = quads[k];
        p.setPipeline(drawPipe);
        p.setBindGroup(0, q.tex ? (q.tex.handle as any).group : blankGroup, [k * STRIDE]);
        p.draw(6);
        // its text, in the same pass, by the same camera: it can't drift from its page; cut to the page, as the
        // reader's own layer cuts it (reader.css .bubble-layer)
        const g = q.glyphs, ov = overAt[k], text = !!gl && !!(g && g[1]);
        if (!q.tex || (!text && !ov.length)) continue;
        const x0 = Math.max(0, q.x), y0 = Math.max(0, q.y), x1 = Math.min(W, q.x + q.w), y1 = Math.min(H, q.y + q.h);
        if (x1 <= x0 || y1 <= y0) continue;
        p.setScissorRect(x0, y0, x1 - x0, y1 - y0);
        if (ov.length) p.setPipeline(overPipe);
        ov.forEach((slot, j) => { if (slot < 0) return; const t = q.over![j].tex; p.setBindGroup(0, t ? (t.handle as any).group : blankGroup, [slot * STRIDE]); p.draw(6); });
        if (!text) { p.setScissorRect(0, 0, W, H); continue; }
        p.setPipeline(glyphPipe);
        p.setBindGroup(0, glyphGroup);
        p.setVertexBuffer(0, glyphBuf);
        // (in runs where some are by subpixels (Quad runs), each in its place in the order, as the DOM paints them)
        for (const [lcd, from, n] of q.runs || [[0, g![0], g![1]]]) {
          if (!lcd) { p.setPipeline(glyphPipe); p.draw(4, n, 0, from); continue; }
          p.setPipeline(lcdOutPipe); p.draw(4, n, 0, from); p.setPipeline(lcdInPipe); p.draw(4, n, 0, from);
        }
        p.setScissorRect(0, 0, W, H);
      }
      p.end();
      device.queue.submit([enc.finish()]);
    },
    onLost(fn) { lostFn = fn; },
    onError(fn) { errFn = fn; },
    onSaved(fn) { savedFn = fn; },
    destroy() { dead = true; try { ctx.unconfigure(); } catch {} device.destroy(); },
    loseForTest() { device.destroy(); },
  };
}

// ── WebGL2 ──
const GL_VS = `#version 300 es
uniform vec4 u_rect; out vec2 v_uv;
void main() {
  vec2 c[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(0,1), vec2(0,1), vec2(1,0), vec2(1,1));
  vec2 k = c[gl_VertexID];
  gl_Position = vec4(mix(u_rect.x, u_rect.z, k.x), mix(u_rect.y, u_rect.w, k.y), 0.0, 1.0);
  v_uv = k;
}`;
const GL_FS = `#version 300 es
precision highp float;
uniform highp sampler2D u_t; uniform vec4 u_color; uniform vec4 u_mode; in vec2 v_uv; out vec4 o;
vec3 pixel(ivec2 p, ivec2 size) {
  float r = texelFetch(u_t, clamp(p, ivec2(0), size - 1), 0).r;
  ivec2 entry = ivec2(int(round(r * 255.0)) * 4, size.y);
  return vec3(r, texelFetch(u_t, entry + ivec2(1, 0), 0).r, texelFetch(u_t, entry + ivec2(2, 0), 0).r);
}
void main() {
  vec3 c;
  if (u_mode.w > 0.0) {
    // Like WebGPU, filter the reconstructed colours in full-page space.
    ivec2 size = textureSize(u_t, 0) - ivec2(0, 1);
    vec2 p = v_uv * vec2(float(size.x), u_mode.w) - 0.5;
    ivec2 a = ivec2(floor(p));
    vec2 f = fract(p);
    c = mix(mix(pixel(a, size), pixel(a + ivec2(1, 0), size), f.x),
            mix(pixel(a + ivec2(0, 1), size), pixel(a + ivec2(1, 1), size), f.x), f.y);
  } else {
    c = u_mode.x > 0.5 ? u_color.rgb : texture(u_t, vec2(v_uv.x, v_uv.y * u_mode.z)).rgb;
    if (u_mode.w < -1.5) c = c.rrr;
    else if (u_mode.w < 0.0) c = c.rgr;
  }
  o = vec4(c * u_mode.y, 1.0);
}`;
// (OVER_FS's, in GLSL: drawn by GL_VS's quad)
const GL_OVER_FS = `#version 300 es
precision highp float;
uniform sampler2D u_t; uniform vec4 u_color; uniform vec4 u_mode; uniform vec4 u_pad; uniform vec4 u_box; uniform vec4 u_ring; uniform vec4 u_shadow; uniform float u_h;
in vec2 v_uv; out vec4 o;
float rbox(vec2 p, vec2 h, float r) { vec2 d = abs(p) - h + vec2(r); return length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0) - r; }
float erf1(float x) { float a = x * x; return sign(x) * sqrt(1.0 - exp(-a * (1.2732395 + 0.147 * a) / (1.0 + 0.147 * a))); }
void main() {
  float lit = u_mode.y;
  if (u_mode.x < 0.5) { vec4 c = texture(u_t, v_uv); o = vec4(c.rgb * lit * c.a, c.a); return; }
  if (u_mode.x > 1.5) {
    vec2 ab = u_box.zw - u_box.xy, rel = vec2(gl_FragCoord.x, u_h - gl_FragCoord.y) - u_box.xy;
    float L = max(length(ab), 1e-4); vec2 d = ab / L;
    float t = dot(rel, d), n = dot(rel, vec2(-d.y, d.x)), best = 1e9;
    if (u_pad.y <= 0.0) best = max(max(-t, t - L), 0.0);
    else {
      float P = u_pad.y + u_pad.z, k = floor((t + u_pad.w) / P);
      for (int j = -1; j <= 1; j++) {
        float lo = max((k + float(j)) * P - u_pad.w, 0.0), hi = min((k + float(j)) * P - u_pad.w + u_pad.y, L);
        if (hi >= lo) best = min(best, max(max(lo - t, t - hi), 0.0));
      }
    }
    float a = clamp(u_pad.x - sqrt(best * best + n * n) + 0.5, 0.0, 1.0) * u_color.a;
    o = vec4(u_color.rgb * a * lit, a); return;
  }
  vec2 hs = u_box.zw * 0.5, at = vec2(gl_FragCoord.x, u_h - gl_FragCoord.y) - u_box.xy - hs;
  float r = min(u_pad.x, min(hs.x, hs.y)), inside = clamp(0.5 - rbox(at, hs, r), 0.0, 1.0), sg = u_pad.w * 0.5;
  float ds = rbox(at - vec2(0.0, u_pad.z), hs, r);
  float sc = (sg > 0.0 ? 0.5 - 0.5 * erf1(ds / (sg * 1.4142136)) : clamp(0.5 - ds, 0.0, 1.0)) * u_shadow.a * (1.0 - inside);
  vec4 c = vec4(u_shadow.rgb * sc, sc);
  float rc = clamp(0.5 - rbox(at, hs + vec2(u_pad.y), r + u_pad.y), 0.0, 1.0) * (1.0 - inside) * u_ring.a * step(0.001, u_pad.y);
  c = vec4(u_ring.rgb * rc, rc) + c * (1.0 - rc);
  float fc = inside * u_color.a;
  c = vec4(u_color.rgb * fc, fc) + c * (1.0 - fc);
  o = vec4(c.rgb * lit, c.a);
}`;
// (GLYPH_WGSL's, in GLSL: the store a float texture, 2048 float4s a row)
const GL_GLYPH_VS = `#version 300 es
uniform vec2 u_size;
layout(location = 0) in vec2 i_o; layout(location = 1) in vec2 i_a; layout(location = 2) in vec2 i_b;
layout(location = 3) in vec4 i_uv; layout(location = 4) in vec4 i_c; layout(location = 5) in vec4 i_p;
out vec2 v_uv; out vec4 v_c; flat out vec4 v_p;
void main() {
  vec2 k = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 at = i_o + k.x * i_a + k.y * i_b;
  gl_Position = vec4(at.x / u_size.x * 2.0 - 1.0, 1.0 - at.y / u_size.y * 2.0, 0.0, 1.0);
  v_uv = mix(i_uv.xy, i_uv.zw, k); v_c = i_c; v_p = i_p;
}`;
const GL_GLYPH_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D u_t; uniform sampler2D u_d; uniform int u_lcd; in vec2 v_uv; in vec4 v_c; flat in vec4 v_p; out vec4 o;
${SLUG('glsl')}
void main() {
  if (u_lcd > 0) {   // (by subpixels: the ground let go a channel at a time (1), then the colour put in (2))
    ivec2 t = ivec2(floor(v_uv * vec2(textureSize(u_t, 0))));
    vec3 c = vec3(texelFetch(u_t, t - ivec2(1, 0), 0).r, texelFetch(u_t, t, 0).r, texelFetch(u_t, t + ivec2(1, 0), 0).r) * v_c.a;
    o = vec4(u_lcd == 1 ? c : v_c.rgb * c, 0.0);
    return;
  }
  float a = v_p.y < 0.5 ? texelFetch(u_t, ivec2(floor(v_uv * vec2(textureSize(u_t, 0)))), 0).r : cover(v_uv, v_p);
  a *= v_c.a;
  o = vec4(v_c.rgb * a, a);
}`;
const GL_LZ_VS = `#version 300 es
void main() { vec2 p[3] = vec2[3](vec2(-1,-1), vec2(3,-1), vec2(-1,3)); gl_Position = vec4(p[gl_VertexID], 0.0, 1.0); }`;
const GL_LZ_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D u_t; uniform vec2 u_src; uniform vec2 u_dir; uniform float u_scale; out vec4 o;
float lz(float x) { float a = abs(x); if (a < 1e-5) return 1.0; if (a >= 3.0) return 0.0; float px = 3.14159265 * x; return 3.0 * sin(px) * sin(px / 3.0) / (px * px); }
void main() {
  bool horiz = u_dir.x > 0.5;
  vec2 p = gl_FragCoord.xy;
  float c = (horiz ? p.x : p.y) * u_scale - 0.5;
  float f = 1.0 / max(u_scale, 1.0), sup = 3.0 * max(u_scale, 1.0);
  int lo = int(floor(c - sup)) + 1, hi = int(floor(c + sup)), n = int(horiz ? u_src.x : u_src.y);
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = lo; i <= hi; i++) {
    float w = lz((float(i) - c) * f);
    int ii = clamp(i, 0, n - 1);
    acc += w * texelFetch(u_t, horiz ? ivec2(ii, int(p.y)) : ivec2(int(p.x), ii), 0);
    ws += w;
  }
  o = vec4((acc / ws).rgb, 1.0);
}`;

export function webgl2(canvas: OffscreenCanvas | HTMLCanvasElement, side = ATLAS): Backend | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
  if (!gl || gl.isContextLost()) return null;   // (lost: tried again once restored)
  const prog = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    return p;
  };
  const draw = prog(GL_VS, GL_FS), lz = prog(GL_LZ_VS, GL_LZ_FS), glyph = prog(GL_GLYPH_VS, GL_GLYPH_FS), over = prog(GL_VS, GL_OVER_FS);
  const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
  const ov = Object.fromEntries(['rect', 'color', 'mode', 'pad', 'box', 'ring', 'shadow', 't', 'h'].map((n) => [n, loc(over, `u_${n}`)]));
  const ou = new Float32Array(28);
  const d = { rect: loc(draw, 'u_rect'), color: loc(draw, 'u_color'), mode: loc(draw, 'u_mode'), t: loc(draw, 'u_t') };
  const l = { src: loc(lz, 'u_src'), dir: loc(lz, 'u_dir'), scale: loc(lz, 'u_scale'), t: loc(lz, 'u_t') };
  const half = !!gl.getExtension('EXT_color_buffer_float');
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const fb = gl.createFramebuffer();
  const maxDim = Math.min(16384, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
  // the text: the atlas (one byte a texel) and the glyph instances' buffer, in a vertex array of their own
  const g = { size: loc(glyph, 'u_size'), t: loc(glyph, 'u_t'), d: loc(glyph, 'u_d'), lcd: loc(glyph, 'u_lcd') };
  let atlasSize = Math.min(side, maxDim);
  const atlasOf = (n: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, n, n);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  let atlas = atlasOf(atlasSize);
  const atlasFb = gl.createFramebuffer();
  const storeOf = (n: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 2048, n / 2048);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  let store = storeOf(STORE_FIRST), storeN = STORE_FIRST;
  const gvao = gl.createVertexArray(), gbuf = gl.createBuffer();
  gl.bindVertexArray(gvao); gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
  for (const [at, n, off] of [[0, 2, 0], [1, 2, 8], [2, 2, 16], [3, 4, 24], [4, 4, 40], [5, 4, 56]]) {
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, GLYPH_F * 4, off); gl.vertexAttribDivisor(at, 1);
  }
  gl.bindVertexArray(vao);
  const tex = (w: number, h: number, fmt: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const lzPass = (src: WebGLTexture, sw: number, sh: number, horiz: boolean, scale: number, dst: WebGLTexture, w: number, h: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst, 0);
    gl.viewport(0, 0, w, h);
    gl.useProgram(lz);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform1i(l.t, 0);
    gl.uniform2f(l.src, sw, sh); gl.uniform2f(l.dir, horiz ? 1 : 0, horiz ? 0 : 1); gl.uniform1f(l.scale, scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  let lostFn: ((why: string) => void) | null = null, dead = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!dead) { dead = true; lostFn?.('WebGL context lost'); } });
  return {
    kind: 'webgl2', maxDim, sync: true,
    resize(w, h) { canvas.width = w; canvas.height = h; },
    upload(src, sw, sh, dw, dh) {   // (a picture with see-through parts is kept as it is too)
      const { mono, indexed, rg, raw } = src as { mono?: Uint8Array; indexed?: Uint8Array; rg?: Uint8Array; raw?: Uint8Array };
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      const compact = mono || rg;
      if (compact) {
        if (sw !== dw || sh !== dh || compact.length !== sw * sh * (mono ? 1 : 2)) throw new Error('Invalid compact page');
        const handle = tex(sw, sh, mono ? gl.R8 : gl.RG8);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sw, sh, mono ? gl.RED : gl.RG, gl.UNSIGNED_BYTE, compact);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        return { w: dw, h: dh, bytes: compact.length, paired: !!rg, mono: !!mono, handle };
      }
      if (indexed) {
        if (sw !== dw || sh !== dh || sh >= maxDim || sw < 1024 || indexed.length !== sw * (sh + 1)) throw new Error('Invalid indexed page');
        const handle = tex(sw, sh + 1, gl.R8);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sw, sh + 1, gl.RED, gl.UNSIGNED_BYTE, indexed);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        return { w: dw, h: dh, bytes: indexed.length, indexed: true, handle };
      }
      const full = tex(sw, sh, gl.RGBA8);
      if (raw) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
      let out = full;
      if (dw !== sw || dh !== sh) {
        const mid = tex(dw, sh, half ? gl.RGBA16F : gl.RGBA8);
        out = tex(dw, dh, gl.RGBA8);
        lzPass(full, sw, sh, true, sw / dw, mid, dw, sh);
        lzPass(mid, dw, sh, false, sh / dh, out, dw, dh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteTexture(full); gl.deleteTexture(mid);
      }
      return { w: dw, h: dh, bytes: dw * dh * 4, handle: out };
    },
    text: 'gpu', get atlasSize() { return atlasSize; }, atlasMost: maxDim, get storeSize() { return storeN; },
    resizeAtlas(n, rows = [[0, 0, atlasSize]]) {
      if (dead || n < atlasSize || n > maxDim) return false;
      const next = atlasOf(n);   // (bound: copied into from the old one, read as a framebuffer)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, atlasFb);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, atlas, 0);
      for (const [src, dst, h] of rows) gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, dst, 0, src, atlasSize, h);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.deleteTexture(atlas); atlas = next; atlasSize = n;
      return true;
    },
    storeResize(n) { if (dead) return; gl.deleteTexture(store); store = storeOf(n); storeN = n; },
    storePut(at, data) {
      if (dead) return;
      gl.bindTexture(gl.TEXTURE_2D, store);
      // (a row of 2048 float4s at a time: the first from its place, the last to its end)
      for (let i = 0, n = data.length / 4; i < n;) {
        const x = (at + i) & 2047, y = (at + i) >> 11, w = Math.min(2048 - x, n - i);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, 1, gl.RGBA, gl.FLOAT, data, i * 4);
        i += w;
      }
    },
    atlasPut(x, y, w, h, data) {
      if (dead) return;
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    },
    updateFrame(t, frame) {
      gl.bindTexture(gl.TEXTURE_2D, t.handle as WebGLTexture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    },
    free(t) { gl.deleteTexture(t.handle as WebGLTexture); },
    draw(ground, card, quads, dim, glyphs) {
      if (dead) return;
      const W = canvas.width, H = canvas.height;
      if (glyphs.length) { gl.bindBuffer(gl.ARRAY_BUFFER, gbuf); gl.bufferData(gl.ARRAY_BUFFER, glyphs, gl.STREAM_DRAW); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.clearColor(ground[0], ground[1], ground[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(draw);
      gl.uniform1i(d.t, 0); gl.activeTexture(gl.TEXTURE0);
      for (const q of quads) {
        if (!q.tex) {
          const fill = q.fill ?? card;
          gl.uniform4f(d.color, fill[0], fill[1], fill[2], 1);
        }
        // (a texture's first row is the page's top, drawn at the quad's top: v 0)
        gl.uniform4f(d.rect, q.x / W * 2 - 1, 1 - q.y / H * 2, (q.x + q.w) / W * 2 - 1, 1 - (q.y + q.h) / H * 2);
        gl.uniform4f(d.mode, q.tex ? 0 : 1, 1 - dim, q.tex?.topRows ? q.tex.h / q.tex.topRows : 1, q.tex?.indexed ? q.tex.h : q.tex?.mono ? -2 : q.tex?.paired ? -1 : 0);
        gl.bindTexture(gl.TEXTURE_2D, q.tex ? q.tex.handle as WebGLTexture : null);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        // what goes over it, then its text, in the same pass, by the same camera, cut to its page (GPU y up: the
        // scissor from the bottom)
        const gq = q.glyphs, os = q.over || [], text = !!(gq && gq[1] && glyphs.length);
        if (!q.tex || (!text && !os.length)) continue;
        const x0 = Math.max(0, q.x), y0 = Math.max(0, q.y), x1 = Math.min(W, q.x + q.w), y1 = Math.min(H, q.y + q.h);
        if (x1 <= x0 || y1 <= y0) continue;
        gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, H - y1, x1 - x0, y1 - y0);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        if (os.length) {
          gl.useProgram(over); gl.uniform1i(ov.t, 0); gl.uniform1f(ov.h, H);
          for (const o of os) {
            overUniforms(ou, 0, o, W, H, 1 - dim);
            ['rect', 'color', 'mode', 'pad', 'box', 'ring', 'shadow'].forEach((n, j) => gl.uniform4fv(ov[n], ou.subarray(j * 4, j * 4 + 4)));
            gl.bindTexture(gl.TEXTURE_2D, o.tex ? o.tex.handle as WebGLTexture : null);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
          }
        }
        if (text) {
        gl.useProgram(glyph); gl.bindVertexArray(gvao);
        gl.uniform2f(g.size, W, H); gl.uniform1i(g.t, 0); gl.uniform1i(g.d, 1);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, store); gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlas);
        // (each instance's attributes from its own offset: drawArraysInstanced has no first instance)
        gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
        const run = (r: [number, number]) => {
          for (const [at, , off] of [[0, 2, 0], [1, 2, 8], [2, 2, 16], [3, 4, 24], [4, 4, 40], [5, 4, 56]]) gl.vertexAttribPointer(at, [2, 2, 2, 4, 4, 4][at], gl.FLOAT, false, GLYPH_F * 4, off + r[0] * GLYPH_F * 4);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r[1]);
        };
        for (const [lcd, from, n] of q.runs || [[0, gq![0], gq![1]]]) {
          if (!lcd) { gl.uniform1i(g.lcd, 0); run([from, n]); continue; }
          gl.uniform1i(g.lcd, 1); gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE); run([from, n]);
          gl.uniform1i(g.lcd, 2); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); run([from, n]);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
        }
        gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
        gl.bindVertexArray(vao); gl.useProgram(draw);
        gl.uniform1i(d.t, 0);
      }
    },
    onLost(fn) { lostFn = fn; },
    destroy() { dead = true; (gl.getExtension('WEBGL_lose_context') as { loseContext(): void } | null)?.loseContext(); },
    loseForTest() { const x = gl.getExtension('WEBGL_lose_context') as { loseContext(): void; restoreContext(): void } | null; x?.loseContext(); setTimeout(() => x?.restoreContext(), 300); },
  };
}

// No GPU context at all (none in the browser, or none given to this page): the pages drawn by the browser's own 2D
// canvas, each kept as a canvas of its shown size (made at once, the browser's 'high' resize), drawn at their places.
// Slower than the GPU's ways and with the browser's resize instead of Lanczos-3, but the pages show.
export function canvas2d(canvas: OffscreenCanvas | HTMLCanvasElement): Backend | null {
  const ctx = canvas.getContext('2d', { alpha: false }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) return null;
  const surface = (w: number, h: number) => {
    const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!g) throw new Error('out-of-memory');
    g.imageSmoothingQuality = 'high';
    return { c, g };
  };
  const rgb = (c: number[], k = 1) => `rgb(${c.slice(0, 3).map((v) => Math.round(v * k * 255)).join(',')})`;
  return {
    kind: 'canvas2d', maxDim: 16384, sync: true,
    resize(w, h) { canvas.width = w; canvas.height = h; },
    upload(src, sw, sh, dw, dh) {
      const { c, g } = surface(dw, dh);
      g.drawImage(src as CanvasImageSource, 0, 0, sw, sh, 0, 0, dw, dh);
      return { w: dw, h: dh, bytes: dw * dh * 4, handle: c };
    },
    text: 'fill', atlasSize: 0, atlasMost: 0, resizeAtlas: () => false, atlasPut() {}, storeSize: 0, storePut() {}, storeResize() {},
    updateFrame(t, frame) {
      const g = (t.handle as OffscreenCanvas).getContext('2d')!;
      g.clearRect(0, 0, t.w, t.h);
      g.drawImage(frame, 0, 0);
    },
    free(t) { const c = t.handle as { width: number; height: number }; c.width = c.height = 0; },
    draw(ground, card, quads, dim, glyphs, keys) {
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = rgb(ground); ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const q of quads) {
        if (q.tex) ctx.drawImage(q.tex.handle as CanvasImageSource, q.x, q.y, q.w, q.h);
        else { ctx.fillStyle = rgb(q.fill ?? card); ctx.fillRect(q.x, q.y, q.w, q.h); }
        // what goes over it (its pictures; its cards, with the canvas's own shadow), then its text, each glyph from its
        // face (the render thread holds the page's faces), cut to the page; an outline a round-joined stroke under
        // every glyph (its instances come first)
        const gq = q.glyphs, text = !!(gq && gq[1] && keys);
        if (q.tex && (text || q.over)) {
          ctx.save();
          ctx.beginPath(); ctx.rect(q.x, q.y, q.w, q.h); ctx.clip();
          for (const o of q.over || []) {
            if (o.tex) { ctx.drawImage(o.tex.handle as CanvasImageSource, o.x, o.y, o.w, o.h); continue; }
            if (o.line) {
              const l = o.line;
              ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = 2 * l[4]; ctx.setLineDash(l[5] > 0 ? [l[5], l[6]] : []); ctx.lineDashOffset = l[7];
              ctx.strokeStyle = `rgba(${[8, 9, 10].map((k) => Math.round(l[k] * 255)).join(',')},${l[11]})`;
              ctx.beginPath(); ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); ctx.stroke(); ctx.restore();
              continue;
            }
            const c = o.card!, rgba = (j: number) => `rgba(${[0, 1, 2].map((k) => Math.round(c[j + k] * 255)).join(',')},${c[j + 3]})`;
            ctx.save();
            ctx.shadowColor = rgba(12); ctx.shadowBlur = c[11]; ctx.shadowOffsetY = c[10];
            ctx.beginPath(); ctx.roundRect(o.x, o.y, o.w, o.h, c[0]); ctx.fillStyle = rgba(1); ctx.fill();
            ctx.restore();
            if (c[5] > 0) { ctx.beginPath(); ctx.roundRect(o.x - c[5] / 2, o.y - c[5] / 2, o.w + c[5], o.h + c[5], c[0] + c[5] / 2); ctx.lineWidth = c[5]; ctx.strokeStyle = rgba(6); ctx.stroke(); }
          }
          ctx.lineJoin = 'round'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
          for (let k = text ? gq![0] : 0; text && k < gq![0] + gq![1]; k++) {
            const o = k * GLYPH_F, key = keys[glyphs[o]], cut = key.indexOf('\u0001');
            const sc = glyphs[o + 3], sx = glyphs[o + 5], grow = glyphs[o + 10];
            if (glyphs[o + 4]) ctx.setTransform(0, sc * sx, -sc, 0, glyphs[o + 1], glyphs[o + 2]); else ctx.setTransform(sc * sx, 0, 0, sc, glyphs[o + 1], glyphs[o + 2]);
            ctx.font = key.slice(0, cut);
            const colour = `rgba(${[6, 7, 8].map((j) => Math.round(glyphs[o + j] * 255)).join(',')},${glyphs[o + 9]})`;
            if (grow > 0) { ctx.strokeStyle = colour; ctx.lineWidth = 2 * grow / sc; ctx.strokeText(key.slice(cut + 1).replace(VERT, ''), 0, 0); }
            ctx.fillStyle = colour; ctx.fillText(key.slice(cut + 1).replace(VERT, ''), 0, 0);
          }
          ctx.restore();
        }
        if (dim > 0) { ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(q.x, q.y, q.w, q.h); }
      }
    },
    onLost() {},
    destroy() {},
  };
}
