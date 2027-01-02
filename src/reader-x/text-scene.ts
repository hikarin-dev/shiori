// reader-x/text-scene.ts — a page's text as the GPU draws it (glyphs.ts Scene), read once from its text layer's own
// layout: the layer (layers.ts) is built as the current engine builds it, laid out at its page's size but unseen
// (reader.css .rx-layers), and each glyph is placed where the browser put it, its face, size and colours as set, its
// outline's width as the layer's own. Read again only when the layer changes (a balloon revealed, a face come in, a
// new size); the DOM stays for selection, the pointer and feedback.
import { GLYPH, REF, VERT, glyphKey, type Pic, type Scene } from './glyphs';
import { studyFaceList } from '@lib/study-fonts.js';

const meas = document.createElement('canvas').getContext('2d')!;
const metrics = new Map<string, { asc: number; desc: number }>();
// a face's ascent and descent at REF px (the content box the browser gives a run of it)
function fontBox(font: string) {
  let m = metrics.get(font);
  if (!m) { meas.font = font; const t = meas.measureText('H'); m = { asc: t.fontBoundingBoxAscent, desc: t.fontBoundingBoxDescent }; metrics.set(font, m); }
  return m;
}
// How far a run's baseline is below the top of its box, as the browser sets it (CSS px): its box is the face's ascent
// and descent each rounded to a device px, by rules of its own (at times a px over the face's own), so it is read off a
// line of the same face and size, once a face, size and scale
const drops = new Map<string, number>();
document.fonts.addEventListener('loadingdone', () => drops.clear());   // (read again once a face is in)
let dropHost: HTMLElement | null = null;
function drop(cs: CSSStyleDeclaration) {
  const k = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily} ${devicePixelRatio}`;
  let d = drops.get(k);
  if (d == null) {
    if (!dropHost?.isConnected) {
      dropHost = document.createElement('div');
      dropHost.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:pre;contain:layout';
      document.body.append(dropHost);
    }
    const line = document.createElement('span'), mark = document.createElement('i');
    line.style.cssText = `font-style:${cs.fontStyle};font-weight:${cs.fontWeight};font-size:${cs.fontSize};font-family:${cs.fontFamily};line-height:normal`;
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    line.append('H', mark);
    dropHost.append(line);
    const r = document.createRange();
    r.setStart(line.firstChild!, 0); r.setEnd(line.firstChild!, 1);
    d = mark.getBoundingClientRect().bottom - r.getBoundingClientRect().top;
    line.remove();
    drops.set(k, d);
  }
  return d;
}
// A card's look (reader.css .study-text.boxed: unseen in the layer, drawn by the GPU), read off one out of the layer:
// its fill, corner, ring and drop shadow (box-shadow's spread-only shadow taken as the ring)
let cardLook: number[] | null = null;
function card() {
  if (cardLook) return cardLook;
  if (!dropHost?.isConnected) drop(getComputedStyle(document.body));
  const el = document.createElement('div');
  el.className = 'study-text boxed';
  dropHost!.append(el);
  const cs = getComputedStyle(el), radius = parseFloat(cs.borderTopLeftRadius) || 0;
  let ring = [0, 0, 0, 0, 0], drop_ = [0, 0, 0, 0, 0, 0];
  // (each shadow: its colour, then x, y, blur, spread, as the browser gives them)
  for (const m of cs.boxShadow.matchAll(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/g)) {
    const c = rgba(m[1]), [x, y, blur, spread] = m.slice(2).map(Number);
    if (!x && !y && !blur && spread > 0) ring = [spread, ...c];
    else drop_ = [y, blur, ...c];
  }
  cardLook = [radius, ...rgba(cs.backgroundColor), ...ring, ...drop_];
  el.remove();
  return cardLook;
}
// How a face shapes a word: whether it changes a letter by its neighbours (contextual alternates: a lettered face's
// "I" in "DID" takes its serifs), and the pairs it joins into one glyph (ligatures: "fi"), found once a face by
// drawing words whole and a letter at a time (each where the whole word's shaping put it) and comparing. A word of a
// face that changes no letter, with none of its pairs, is drawn a glyph at a time, each glyph once for every word:
// a gallery's words share a few dozen of them.
type Shaping = { context: boolean; joins: string[] };
const shapings = new Map<string, Shaping>();
const SAMPLE = ['DID', 'III', 'LLEE', 'OOSS', 'TTAA', 'RRNN', 'MMWW', 'eell', 'oossa', 'ttnn', 'did', 'Wait!'];
const PAIRS = ['fi', 'fl', 'ff', 'ft', 'fj', 'fb', 'fh', 'fk', 'Th', 'st', 'ct', 'tt'];
let probeCtx: OffscreenCanvasRenderingContext2D | null = null;
function differs(font: string, word: string): boolean {
  const c = probeCtx ??= new OffscreenCanvas(REF * 8, REF * 2).getContext('2d', { willReadFrequently: true })!;
  const W = c.canvas.width, H = c.canvas.height, y = REF * 1.3;
  const shot = (whole: boolean) => {
    c.clearRect(0, 0, W, H); c.font = font; c.fillStyle = '#000';
    if (whole) c.fillText(word, 8, y);
    else { let at = 0; for (const ch of word) { c.fillText(ch, 8 + c.measureText(word.slice(0, at)).width, y); at += ch.length; } }
    return c.getImageData(0, 0, W, H).data;
  };
  const a = shot(true), b = shot(false);
  for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 128) return true;
  return false;
}
function shaping(font: string): Shaping {
  let s = shapings.get(font);
  if (s) return s;
  s = { context: SAMPLE.some((w) => differs(font, w)), joins: PAIRS.filter((p) => differs(font, p)) };
  if (document.fonts.check(font, SAMPLE.join(''))) shapings.set(font, s);   // (a face not in yet: asked again)
  return s;
}
const advances = new Map<string, number>();
function advance(font: string, ch: string) {
  const k = glyphKey(font, ch);
  let a = advances.get(k);
  if (a == null) { meas.font = font; a = meas.measureText(ch).width; advances.set(k, a); }
  return a;
}
// Where each glyph of a word starts, from the word's own start, in REF px: the width of the word up to and including
// it, less its own advance (a pair's kerning is the first glyph's: the width up to it alone would lack it). The browser
// shapes a word as canvas does, at a scale of its size: a word's glyphs placed from these and the word's box land where
// the browser put each (within a hundredth of a px), at a fifth of the reads of a box a letter.
const offsets = new Map<string, number[]>();
function offsetsOf(font: string, word: string, glyphs: string[]) {
  const k = glyphKey(font, word);
  let o = offsets.get(k);
  if (!o) {
    if (offsets.size > 20000) offsets.clear();
    meas.font = font;
    o = [];
    let at = 0;
    for (const g of glyphs) { at += g.length; o.push(meas.measureText(word.slice(0, at)).width - advance(font, g)); }
    offsets.set(k, o);
  }
  return o;
}
const colours = new Map<string, number[]>();
function rgba(css: string): number[] {
  let c = colours.get(css);
  if (c) return c;
  const m = /rgba?\(([^)]+)\)/.exec(css);
  let v = m ? m[1].split(/[\s,/]+/).filter(Boolean).map(Number) : null;
  if (!v || v.length < 3 || v.some((n) => !Number.isFinite(n))) {   // (another notation: as a canvas reads it)
    meas.fillStyle = '#000'; meas.fillStyle = css;
    const s = String(meas.fillStyle);
    v = s[0] === '#' ? [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16)) : (/rgba?\(([^)]+)\)/.exec(s)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number) || [0, 0, 0]);
  }
  c = [v[0] / 255, v[1] / 255, v[2] / 255, v.length > 3 ? v[3] : 1];
  colours.set(css, c);
  return c;
}
// (text-orientation: mixed sets these upright in a column, the rest sideways: CJK, kana, Hangul, full-width forms)
const UPRIGHT = /[ᄀ-ᇿ⺀-⿿　-鿿ꥠ-꥿가-퟿豈-﫿︐-︟︰-﹏＀-￯]|[\u{20000}-\u{3ffff}]/u;
const transform = (s: string, how: string) => (how === 'uppercase' ? s.toUpperCase() : how === 'lowercase' ? s.toLowerCase() : s);

// Each bubble is absolutely positioned in page coordinates. A local edit
// can reuse the other bubbles' measured runs at the same layout size.
// Keep only a bounded copy while its interactive wrap is alive. The main
// glyph buffer is transferred to the renderer and becomes detached here.
type Runs = { width: number; height: number; dpr: number; scale: string; keys: string[]; glyphs: Float32Array;
  ranges: Map<Element, [number, number]>; edited: boolean };
export function sceneReader() {
  let held = new WeakMap<HTMLElement, Runs>();
  function changed(wrap: HTMLElement, el: Element) {
    const runs = held.get(wrap);
    if (!runs) return;
    const text = el.closest('.study-text');
    if (text) runs.ranges.delete(text);
    else if (!el.closest('.bubble-box')) { held.delete(wrap); return; }
    runs.edited = true;
  }
  return { changed, clear: () => { held = new WeakMap(); },
    read: (wrap: HTMLElement, keep = true) => sceneOf(wrap, keep ? held : undefined) };
}

// The scene of a built layer, laid out in `wrap` (its page's box); null when it can't be read yet (a face on its
// way, its layer not scaled to its box yet)
export function sceneOf(wrap: HTMLElement, held?: WeakMap<HTMLElement, Runs>): Scene | null {
  const box = wrap.getBoundingClientRect();
  if (!(box.width > 0)) return null;
  const layer = wrap.querySelector<HTMLElement>('.bubble-layer');
  if (layer && !layer.style.getPropertyValue('--pgscale')) return null;
  const W = box.width, L = box.left, T = box.top;
  const previous = held?.get(wrap), scale = layer?.style.getPropertyValue('--pgscale') || '';
  const reuse = previous?.edited && previous.width === W && previous.height === box.height &&
    previous.dpr === devicePixelRatio && previous.scale === scale ? previous : null;
  const ranges = held && new Map<Element, [number, number]>();
  const keys: string[] = [], keyAt = new Map<string, number>(), out: number[] = [];
  const range = document.createRange(), starts: number[] = [];
  const put = (font: string, ch: string, x: number, y: number, em: number, turn: number, sx: number, fill: number[], ow: number, oc: number[]) => {
    const k = glyphKey(font, ch);
    let ki = keyAt.get(k);
    if (ki == null) { ki = keys.length; keys.push(k); keyAt.set(k, ki); }
    out.push(ki, (x - L) / W, (y - T) / W, em / W, turn, sx, fill[0], fill[1], fill[2], fill[3], ow / W, oc[0], oc[1], oc[2], oc[3]);
  };
  for (const el of wrap.querySelectorAll<HTMLElement>('.study-text')) {
    if (!el.checkVisibility()) continue;
    const start = out.length;
    starts.push(start / GLYPH);
    const span = reuse?.ranges.get(el);
    if (reuse && span) {
      const g = reuse.glyphs;
      for (let pos = span[0]; pos < span[1]; pos += GLYPH) {
        const key = reuse.keys[g[pos]];
        let index = keyAt.get(key);
        if (index == null) { index = keys.length; keys.push(key); keyAt.set(key, index); }
        out.push(index);
        for (let k = 1; k < GLYPH; k++) out.push(g[pos + k]);
      }
      ranges?.set(el, [start, out.length]);
      continue;
    }
    const ecs = getComputedStyle(el);
    if (ecs.visibility === 'hidden') return null;   // (its face on its way: read once it is in)
    const ow = (parseFloat(ecs.getPropertyValue('--outline-w')) || 0) / 2, oc = ow ? rgba(ecs.getPropertyValue('--outline-c').trim() || '#fff') : [0, 0, 0, 0];
    const walker = document.createTreeWalker(el.querySelector('.study-text-content') || el, NodeFilter.SHOW_TEXT);
    for (let node: Text | null; (node = walker.nextNode() as Text | null);) {
      const cs = getComputedStyle(node.parentElement!);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const px = parseFloat(cs.fontSize), k = px / REF;
      const font = `${cs.fontStyle} ${cs.fontWeight} ${REF}px ${cs.fontFamily}`;
      const fill = rgba(cs.color), fb = fontBox(font);
      const vertical = cs.writingMode.startsWith('vertical'), how = cs.textTransform;
      if (vertical && cs.textCombineUpright === 'all') {   // (set across its column, squeezed to an em)
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect(), s = transform(node.data, how);
        if (!r.width) continue;
        const full = [...s].reduce((a, ch) => a + advance(font, ch), 0) * k, sx = Math.min(1, r.width / Math.max(1e-3, full));
        let x = r.left + r.width / 2 - full * sx / 2;
        const y = r.top + r.height / 2 + (fb.asc - fb.desc) / 2 * k;
        for (const ch of s) { put(font, ch, x, y, px, 0, sx, fill, ow, oc); x += advance(font, ch) * k * sx; }
        continue;
      }
      // Each word drawn as the face shapes it (its ligatures, its letters' alternates by their neighbours: drawn a
      // letter at a time, a lettered face's "I" in "DID" took its serifs), placed where the browser put its first
      // letter; an upright letter in a column (CJK, kana) on its own; a word broken across lines, in two.
      const text = node.data, upright = (raw: string) => vertical && (cs.textOrientation === 'upright' || (cs.textOrientation !== 'sideways' && UPRIGHT.test(raw)));
      let word = '', first: DOMRect | null = null, lineAt = 0;
      const letters: [string, DOMRect][] = [], shape = shaping(font), base = vertical ? 0 : drop(cs);
      // (a line's words read a box a word, each glyph placed from the word's start (offsetsOf): the box a letter was
      // most of a page's read, some 1000 reads of 4 us. A word whose box isn't one (broken across lines), text spaced
      // or shaped by rules of its own, right to left or in a column: a box a letter)
      const byWord = !vertical && !(globalThis as any).__rxLetters && cs.direction !== 'rtl' && (cs.letterSpacing === 'normal' || !parseFloat(cs.letterSpacing))
        && cs.fontFeatureSettings === 'normal' && cs.fontVariantLigatures === 'normal' && cs.fontVariantCaps === 'normal';
      const zs = byWord ? box.width / (parseFloat(wrap.style.width) || box.width) : 1;   // (the wrap's own scale on screen, if any)
      // (each glyph where the browser put its letter, or the word whole where the face shapes it as a whole)
      const at = (s: string, r: DOMRect) => {
        if (!vertical) put(font, s, r.left, r.top + base, px, 0, 1, fill, ow, oc);
        // sideways (a quarter turn clockwise): its baseline down the column, its em box centred on it
        else put(font, s, r.left + r.width / 2 - (fb.asc - fb.desc) / 2 * k, r.top, px, 1, 1, fill, ow, oc);
      };
      const flush = () => {
        if (word && first) {
          const ch = transform(word, how);
          const whole = shape.context || shape.joins.some((p) => ch.includes(p)) || letters.some(([s, r]) => !(r.width || r.height) || transform(s, how).length !== s.length);
          if (whole) at(ch, first);
          else for (const [s, r] of letters) at(transform(s, how), r);
        }
        word = ''; first = null; letters.length = 0;
      };
      const SPACE = /\s|[​-‍﻿]/;
      for (let i = 0; i < text.length;) {
        const cp = text.codePointAt(i)!, n = cp > 0xffff ? 2 : 1, raw = text.slice(i, i + n);
        const at = i; i += n;
        if (SPACE.test(raw)) { flush(); continue; }
        if (byWord && !first) {
          let end = i;
          while (end < text.length && !SPACE.test(text[end])) end++;
          range.setStart(node, at); range.setEnd(node, end);
          const rs = range.getClientRects(), R = rs[0];
          if (rs.length === 1 && R.width > 0) {
            const src = text.slice(at, end), ch = transform(src, how), glyphs = [...ch];
            if (shape.context || shape.joins.some((p) => ch.includes(p)) || ch.length !== src.length) put(font, ch, R.left, R.top + base, px, 0, 1, fill, ow, oc);
            else { const o = offsetsOf(font, ch, glyphs); glyphs.forEach((g, j) => put(font, g, R.left + o[j] * k * zs, R.top + base, px, 0, 1, fill, ow, oc)); }
            i = end;
            continue;
          }
        }
        range.setStart(node, at); range.setEnd(node, at + n);
        const r = range.getBoundingClientRect();
        if (upright(raw)) {
          flush();
          // upright in its column: centred across it, its em box from the top of its advance; marked (VERT), shaped top to
          // bottom where its face is had (shaper.ts: its vertical form and origin)
          if (r.width || r.height) put(font, VERT + transform(raw, how), r.left + r.width / 2 - advance(font, transform(raw, how)) * k / 2, r.top + fb.asc * k, px, 0, 1, fill, ow, oc);
          continue;
        }
        const line = vertical ? r.left + r.width / 2 : r.top + r.height / 2;
        // (a letter joined into a ligature has no box of its own: it goes with the word)
        if (first && (r.width || r.height) && Math.abs(line - lineAt) > px / 2) flush();
        if (!first) { if (!r.width && !r.height) continue; first = r; lineAt = line; }
        word += raw; letters.push([raw, r]);
      }
      flush();
    }
    ranges?.set(el, [start, out.length]);
  }
  // its pictures (study mode: a balloon revealed, its patch of the clean page and its lettered text), and its cards
  const pics: Pic[] = [], cards: number[] = [];
  const pct = (v: string) => (parseFloat(v) || 0) / 100;
  for (const img of wrap.querySelectorAll<HTMLImageElement>('img.study-layer-img')) {
    if (img.classList.contains('study-page-bg') || !img.src || !img.checkVisibility()) continue;
    const inset = /inset\(([^)]*)\)/.exec(img.style.clipPath)?.[1].trim().split(/\s+/).map(pct);
    let r = [0, 0, 1, 1];
    if (inset?.length === 4) r = [inset[3], inset[0], 1 - inset[3] - inset[1], 1 - inset[0] - inset[2]];
    else {
      // (a balloon's lettered text, a picture of the whole page: kept as its balloon's part, with room for its outline)
      const box = img.dataset.feedbackIndex != null ? wrap.querySelector<HTMLElement>(`.bubble-box[data-feedback-index="${img.dataset.feedbackIndex}"]`) : null;
      if (box) {
        const P = 0.04, x = pct(box.style.left) - P, y = pct(box.style.top) - P;
        r = [Math.max(0, x), Math.max(0, y), Math.min(1, x + pct(box.style.width) + 2 * P) - Math.max(0, x), Math.min(1, y + pct(box.style.height) + 2 * P) - Math.max(0, y)];
      }
    }
    if (r[2] > 0 && r[3] > 0) pics.push({ url: img.src, r });
  }
  for (const el of wrap.querySelectorAll<HTMLElement>('.study-text.boxed')) {
    if (!el.checkVisibility()) continue;
    const r = el.getBoundingClientRect(), [rad, f0, f1, f2, f3, rw, r0, r1, r2, r3, dy, blur, d0, d1, d2, d3] = card();
    cards.push((r.left - L) / W, (r.top - T) / W, r.width / W, r.height / W, rad / W, f0, f1, f2, f3, rw / W, r0, r1, r2, r3, dy / W, blur / W, d0, d1, d2, d3);
  }
  const sc: Scene = { keys, g: new Float32Array(out), w: parseFloat(wrap.style.width) || W };
  if (held && ranges) {
    if (sc.g.byteLength <= 256 * 1024) held.set(wrap, { width: W, height: box.height, dpr: devicePixelRatio,
      scale, keys, glyphs: sc.g.slice(), ranges, edited: false });
    else held.delete(wrap);
  }
  if (starts.length > 1) sc.b = starts;
  if (pics.length) sc.pics = pics;
  if (cards.length) sc.cards = new Float32Array(cards);
  return sc;
}

// The faces `families` (as a CSS font-family lists them) are drawn in, as a worker can load them: the page's
// @font-face rules, their addresses made whole, and the lettered faces (study-fonts.js), by their bytes' address.
export function faceSources(families: Set<string>) {
  const out: { family: string; src?: string; url?: string; desc?: Record<string, string> }[] = [];
  const unq = (s: string) => s.trim().replace(/^["']|["']$/g, '');
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    const base = sheet.href || location.href;
    for (const r of rules) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const family = unq(r.style.getPropertyValue('font-family'));
      if (!families.has(family)) continue;
      const src = r.style.getPropertyValue('src').replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, _q, u) => `url("${new URL(u, base).href}")`);
      const desc: Record<string, string> = {};
      for (const [k, p] of [['weight', 'font-weight'], ['style', 'font-style'], ['unicodeRange', 'unicode-range']]) { const v = r.style.getPropertyValue(p); if (v) desc[k] = v; }
      out.push({ family, src, desc });
    }
  }
  for (const f of studyFaceList()) if (families.has(f.family)) out.push(f);
  return out;
}
export const familiesOf = (font: string) => new Set(font.replace(/^.*?\d+px\s+/, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')));
