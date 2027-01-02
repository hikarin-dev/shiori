// A main-thread timer can wake 15 ms late on Windows. Keep the clock off
// that thread, even if the reader is busy. Costs up to one extra CPU core.
export function clock() {
  postMessage('ready');
  self.onmessage = async ({ data }) => {
    const t0 = data.startAt ?? performance.timeOrigin + performance.now();
    for (const [index, due] of (data.times ?? data).entries()) {
      const deadline = t0 + due - performance.timeOrigin;
      const wait = deadline - performance.now() - 16;
      if (wait > 0) await new Promise(done => setTimeout(done, wait));
      while (performance.now() < deadline) { /* independent input clock */ }
      postMessage({ t0, index });
    }
  };
}

// In early trials mark the first usable frame inside the page. Network
// inspection, worker startup and the controller can otherwise shift the
// first deadline by hundreds of milliseconds between implementations.
export function markReady() {
  if (window !== window.top) return;
  const check = t => {
    const screen = document.getElementById('loadingScreen');
    if (screen?.style.display === 'none' && /\p{Nd}/u.test(document.getElementById('pageCounter')?.textContent ?? '')) {
      window.readerReady = performance.timeOrigin + t;
    } else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

export async function drive(trace, reuseClock = false, cadence = false, startAt = null) {
  const worker = window.inputClock;
  let loaded = window.__rx?.loaded;
  const ticks = [];
  let frame;
  if (cadence) {
    const record = t => { ticks.push(performance.timeOrigin + t); frame = requestAnimationFrame(record); };
    frame = requestAnimationFrame(record);
  }
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = e => reject(new Error(e.message));
      worker.onmessage = ({ data: { t0, index } }) => {
        if (!index && startAt != null && window.__rx?.loadLog) {
          // The worker may report this tick late. Credit only pages that
          // were already available on the original schedule.
          const cutoff = t0 - performance.timeOrigin;
          loaded = window.__rx.loadLog.findLast(([at]) => at <= cutoff)?.[2] ?? '';
        }
        const visit = trace[index], x = innerWidth / 2, y = innerHeight / 2;
        const target = document.elementFromPoint(x, y);
        visit.sent = performance.timeOrigin + performance.now() - t0;
        target.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true, cancelable: true, deltaY: visit.back ? -120 : 120, buttons: 1, clientX: x, clientY: y,
        }));
        if (index === trace.length - 1) resolve({ t0, trace, loaded, ticks });
      };
      const times = trace.map(v => v.due);
      worker.postMessage(startAt == null ? times : { startAt, times });
    });
  } finally {
    if (cadence) cancelAnimationFrame(frame);
    if (!reuseClock) worker.terminate();
  }
}
