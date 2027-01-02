import { percentile } from './reader-coverage.mjs';

export const captureSettings = { format: 'png', maxWidth: 768, maxHeight: 432, everyNthFrame: 1 };

export async function recordFrames(session, frames) {
  session.on('Page.screencastFrame', f => {
    session.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    frames.push({ time: f.metadata.timestamp * 1000, data: f.data });
  });
  await session.send('Page.startScreencast', captureSettings);
}

// A canvas on a separate tab emits a known sequence. Use the reader's
// capture settings. Do not subtract this latency from any reader score.
export async function calibrate(page, viewport, count = 60) {
  await page.setViewport(viewport);
  const session = await page.createCDPSession(), frames = [];
  const draw = async n => {
    const canvas = document.createElement('canvas');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    canvas.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
    document.body.append(canvas);
    const ctx = canvas.getContext('2d', { alpha: false });
    const stamps = [];
    for (let id = 1; id <= n; id++) {
      const tick = await new Promise(requestAnimationFrame);
      stamps.push({ tick, issued: performance.timeOrigin + performance.now() });
      // Top and bottom halves have complementary bars. Reject shots
      // without the full pattern or with a tear through the centre.
      for (let k = 0; k < 8; k++) {
        const bit = (id >> k) & 1;
        for (let y = 0; y < 2; y++) {
          ctx.fillStyle = bit === y ? '#111' : '#eee';
          ctx.fillRect(k * canvas.width / 8, y * canvas.height / 2, canvas.width / 8, canvas.height / 2);
        }
      }
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    canvas.remove();
    return stamps;
  };
  const read = async shots => {
    const ctx = new OffscreenCanvas(8, 2).getContext('2d', { willReadFrequently: true });
    const ids = [];
    for (const { data, time } of shots) {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      ctx.drawImage(image, 0, 0, 8, 2);
      image.close();
      const p = ctx.getImageData(0, 0, 8, 2).data;
      let id = 0;
      for (let k = 0; k < 8; k++) {
        const a = p[4 * k], b = p[32 + 4 * k];
        if (Math.abs(a - b) < 150) { id = 0; break; }
        if (a > b) id |= 1 << k;
      }
      if (id) ids.push({ id, time });
    }
    return ids;
  };
  const baseline = await page.evaluate(draw, count);
  await recordFrames(session, frames);
  const stamps = await page.evaluate(draw, count);
  await session.send('Page.stopScreencast');
  await session.detach();
  const markers = await page.evaluate(read, frames);
  const seen = new Set(), lag = [];
  for (const { id, time } of markers) {
    if (id > count || seen.has(id)) continue;
    seen.add(id);
    lag.push(time - stamps[id - 1].issued);
  }
  const cadence = rows => {
    const gaps = rows.slice(1).map(({ tick }, i) => tick - rows[i].tick);
    return { meanMs: (rows.at(-1).tick - rows[0].tick) / gaps.length,
      p50ms: percentile(gaps, 0.5), p95ms: percentile(gaps, 0.95) };
  };
  if (!lag.length) throw Error('No calibration markers captured');
  return { stage: 'calibration', issued: count, captured: lag.length, missed: count - lag.length,
    baseline: cadence(baseline), recording: cadence(stamps), negativeDelays: lag.filter(t => t < 0).length,
    delayMs: { p50: percentile(lag, 0.5), p95: percentile(lag, 0.95), p99: percentile(lag, 0.99) } };
}
