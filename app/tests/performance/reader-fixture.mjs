// Executed in a disposable browser connected to a temporary Desktop library.
// Twelve columns encode eleven bits of page number and one variant bit.
// Grayscale bars travel with the picture. Red/blue ink travels with each
// real Study or Translate bubble. Every row repeats the code for strip view.
export async function seed({ id, first, last, count, rendered, codec, detail, varied = false, thumbs = true }) {
  const api = await import('/app/js/api.js');
  const w = 2400, h = 3400, canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  const { STORED_THUMB_W: width, STORED_THUMB_FORMAT: format } = await import('/app/js/page-thumb-store.js');
  const thumb = thumbs && new OffscreenCanvas(width, Math.round(width * h / w));
  const pending = [];
  const encode = () => canvas.convertToBlob({ type: 'image/' + codec, quality: 0.87 });
  if (first === 1) await api.meta.put({ galleryId: id, title: { english: 'Reader benchmark' }, numPages: count, translated: true });
  let bytes = 0, metadata = 0;
  for (let n = first; n <= last; n++) {
    const bubbles = [];
    if (detail) {
      // High entropy controlled independently of pixel count and number of bubbles.
      const noise = ctx.createImageData(w, h);
      let state = n;
      for (let i = 0; i < noise.data.length; i += 4) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = 128 + (state >>> 25);
        noise.data[i + 3] = 255;
      }
      ctx.putImageData(noise, 0, 0);
    } else {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, w, h);
    }
    if (varied && n % 2) {
      ctx.fillStyle = '#57b483';
      ctx.fillRect(0, 0, 32, h);
    }
    for (let col = 0; col < 12; col++) {
      const bit = (n >> col) & 1;
      const x = 48 + 192 * col;
      ctx.fillStyle = bit ? '#999' : '#222';
      ctx.fillRect(x, 0, 54, h);
      for (let row = 0; row < 6; row++) {
        const box = { x: (x + 58) / w, y: (row + 0.12) / 6, w: 130 / w, h: 0.76 / 6 };
        const tr = varied ? ['Did it\nfit?', 'I will\ntry\nit.', 'Wait!', 'One\nmore\nturn.'][(n + col + row) % 4]
          : `Page\n${n}\nLine\n${row + 1}`;
        const font = ['Nunito-Bold', 'JetBrainsMono-Regular', 'MPLUSRounded1c-Medium'][(row + col) % 3];
        const style = { fontSize: 39, srcFontSize: 38, dir: 'v', fg: bit ? [218, 0, 0] : [0, 0, 218] };
        if (varied) {
          style.font = { name: font, url: location.origin + '/app/fonts/' + font + '.woff2' };
          style.fontSize = 32 + (row % 3);
          style.italic = col % 3 === 1;
          style.bold = row % 3 === 2;
        }
        bubbles.push({
          box, region: box, tr, style, src: varied && row % 2 ? '次はどこへ？' : `本日の記録${n}頁`,
        });
      }
    }
    // Clean pages differ from originals even before any lettering is drawn.
    ctx.fillStyle = '#999';
    ctx.fillRect(48 + 192 * 11, 0, 54, h);
    const bg = await encode();
    bytes += bg.size;
    metadata += new TextEncoder().encode(JSON.stringify(bubbles)).length;
    function letter(original) {
      ctx.fillStyle = original ? '#222' : '#999';
      ctx.fillRect(48 + 192 * 11, 0, 54, h);
      ctx.font = 'bold 38px sans-serif';
      ctx.textAlign = 'center';
      for (const { box, style, src, tr } of bubbles) {
        ctx.fillStyle = original ? '#333' : `rgb(${style.fg.join(',')})`;
        const x = (box.x + box.w / 2) * w, y = (box.y + box.h / 2) * h;
        const lines = original ? [...src] : tr.split('\n');
        lines.forEach((s, i) => ctx.fillText(s, x, y + 14 + (i - (lines.length - 1) / 2) * 40));
      }
    }
    letter(true);
    const original = await encode();
    await api.pages.put(id, n, original);
    // Start every timed reader with the same thumbnail state. Without this
    // the first few readers also decode originals on behalf of later trials.
    if (thumb) {
      thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
      const blob = await thumb.convertToBlob({ type: format.format, quality: format.quality });
      pending.push({ gid: id, n, blob, from: original.size });
    }
    if (rendered) {
      const clean = await createImageBitmap(bg);
      ctx.drawImage(clean, 0, 0);
      clean.close();
      letter(false);
      // Identify stored lettering separately from the same page drawn
      // from Study metadata. This stripe is outside the twelve columns.
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(0, 0, 34, h);
      await api.derived.putTranslation(id, n, { image: await encode(), pipeline: { job: 'fixture' } });
    }
    await api.derived.putStudy(id, n, { bg, page: { w, h }, bubbles });
  }
  if (pending.length) {
    const keys = new Map((await api.pages.list(id)).map(p => [p.pageNum, p.url]));
    const stored = await api.pages.putThumbs(pending.map(p => ({ ...p, key: keys.get(p.n) })));
    if (stored.length !== pending.length || stored.some(ok => !ok)) throw Error('Fixture thumbnail write failed');
  }
  return { w, h, count, codec, detail, varied, thumbs, bubbles: 72, cleanBytes: bytes, metadataBytes: metadata };
}

// Decode after timing. Reject absent or mixed markers instead of guessing a page
// from the navigation counter. Sampling can't establish sharpness or every glyph.
export async function decode({ frames, boxes, view, viewport }) {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const results = [];
  for (const { data, time } of frames) {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bmp;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const px = ctx.getImageData(0, 0, width, height).data;
    const scale = width / viewport.width;
    const slots = boxes.map(box => {
      const x0 = box.left * scale, y0 = box.top * scale;
      const w = box.width * scale, h = box.height * scale;
      let image = 0, text = 0, validImg = true, validText = true, hasInk = false, rows = 0;
      for (let row = 0; row < 6; row++) {
        const cy = y0 + (row + 0.5) * h / 6;
        if (cy < 0.05 * height || cy >= 0.95 * height) continue;
        rows++;
        for (let col = 0; col < 12; col++) {
          const x = x0 + w * (0.02 + 0.08 * col);
          const grey = px[4 * (Math.floor(cy) * width + Math.floor(x + w * 27 / 2400))];
          const bit = grey > 95 ? 1 : 0;
          if (!(Math.abs(grey - (bit ? 153 : 34)) < 32) || (rows > 1 && bit !== ((image >> col) & 1))) validImg = false;
          image |= bit << col;
          if (view === 'off') continue;
          let red = 0, blue = 0;
          // The progress bar at the viewport edge can share the marker's
          // colour. Read the ink inside the page, clear of both UI edges.
          for (let y = Math.max(Math.ceil(height * .02), Math.floor(cy - h / 20)); y < Math.min(height * .98, cy + h / 20); y++) {
            for (let i = Math.floor(x + 0.025 * w); i < x + 0.078 * w; i++) {
              const j = 4 * (width * y + i), colour = px[j] - px[j + 2];
              if (colour > 35) red++;
              if (colour < -35) blue++;
            }
          }
          const ink = red > blue ? 1 : 0;
          if (Math.max(red, blue) >= 3) hasInk = true;
          if (Math.max(red, blue) < 3 || Math.min(red, blue) > 0.1 * Math.max(red, blue)
            || (rows > 1 && ink !== ((text >> col) & 1))) validText = false;
          text |= ink << col;
        }
      }
      if (view === 'swaps') {
        const mark = 4 * (Math.floor(Math.min(height / 2, y0 + h / 2)) * width + Math.floor(x0 + w * 17 / 2400));
        const rendered = px[mark + 1] > Math.max(px[mark], px[mark + 2]) + 90;
        return { image: rows && validImg ? image & 2047 : 0,
          original: !(image >> 11), rendered, hasInk, text: rows && validText ? text : 0 };
      }
      if (!rows || !validImg || image >> 11 !== Number(view !== 'off')) image = 0;
      return { image: image & 2047, text: view === 'off' ? image & 2047 : validText ? text : 0 };
    });
    results.push({ time, slots });
  }
  return results;
}
