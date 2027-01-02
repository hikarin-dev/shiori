import { setTimeout as sleep } from 'node:timers/promises';
import { percentile } from './reader-coverage.mjs';

// Plain wheel input. Classic uses browser scrolling, which needs trusted
// events. Track motion independently of the discrete page marker scores.
export async function scroll(page, { pixels, distance, panel }) {
  const box = page.viewport();
  const x = box.width / 2, y = box.height / 2;
  await page.mouse.move(x, y);
  const start = await page.evaluate(panel => {
    const samples = [];
    const state = window.scrollTest = { samples, input: [], next: [] };
    if (panel) {
      const canvas = state.canvas = document.createElement('canvas');
      canvas.width = 180;
      canvas.height = 240;
      canvas.style.cssText = 'position:fixed;left:0;top:180px;z-index:2147483647';
      document.body.append(canvas);
      const ctx = canvas.getContext('2d');
      ctx.beginPath();
      ctx.strokeStyle = '#f36';
      canvas.addEventListener('pointermove', e => {
        if (e.pointerType !== 'pen' || !e.buttons) return;
        const sent = e.timeStamp;
        state.input.push(performance.now() - sent);
        ctx.lineTo(e.offsetX, e.offsetY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(e.offsetX, e.offsetY);
        requestAnimationFrame(() => state.next.push(performance.now() - sent));
      });
    }
    const record = () => {
      const row = window.__rowRect(1);
      if (row) samples.push([performance.now(), -row.top]);
      state.frame = requestAnimationFrame(record);
    };
    record();
    return samples[0][1];
  }, panel);
  const steps = Math.max(1, Math.ceil(1000 * distance / pixels / 16));
  const delays = [], legMs = [];
  for (const sign of [1, -1]) {
    const began = performance.now();
    let sent = 0;
    for (let step = 1; step <= steps; step++) {
      const due = step * distance / steps;
      const delay = began + due / pixels * 1000 - performance.now();
      if (delay > 0) await sleep(delay);
      const deltaY = Math.round(due) - sent;
      sent += deltaY;
      const before = performance.now();
      const stroke = panel && page._client().send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', buttons: 1, pointerType: 'pen', force: 0.45, timestamp: Date.now() / 1000,
        x: 8 + step % 156, y: 300 + Math.round(60 * Math.sin(step / 5)),
      });
      await page.mouse.wheel({ deltaY: sign * deltaY });
      delays.push(performance.now() - before);
      if (stroke) await stroke;
      if (panel && step === Math.ceil(steps / 2)) {
        await page.setViewport({ ...box, width: sign > 0 ? Math.round(box.width * 0.8) : box.width });
      }
    }
    legMs.push(performance.now() - began);
  }
  await sleep(500);
  const { samples, input, next } = await page.evaluate(() => {
    cancelAnimationFrame(window.scrollTest.frame);
    const { samples, input, next, canvas } = window.scrollTest;
    canvas?.remove();
    delete window.scrollTest;
    return { samples, input, next };
  });
  if (panel && (!input.length || !next.length)) throw Error('No pen samples');
  const motion = samples.slice(1).map(([time, y], i) => [time - samples[i][0], y - samples[i][1]]);
  const peak = Math.max(...samples.map(s => s[1])) - start;
  return { stage: 'continuous', requestedPxPerSecond: pixels, distance, panel, steps, legMs, peak,
    finalOffset: samples.at(-1)[1] - start, samples: samples.length,
    penSamples: input.length, penP95ms: percentile(input, 0.95), penFrameP95ms: percentile(next, 0.95),
    stationary: motion.filter(([, delta]) => !delta).length,
    frameP95ms: percentile(motion.map(([dt]) => dt), 0.95), dispatchP95ms: percentile(delays, 0.95) };
}
