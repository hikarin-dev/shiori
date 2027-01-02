// After npm run build, run node app/tests/performance/reader.mjs.
// The temporary library and Chrome profile contain synthetic data only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, cpus, totalmem, release } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Library } from '../../../desktop/server/library.js';
import { startServer as desktopServer } from '../../../desktop/server/server.js';
import { launch, openPage, startServer } from '../browser/harness.mjs';
import { seed, decode } from './reader-fixture.mjs';
import { stages, delivery, compareDelivery } from './reader-stages.mjs';
import { textStages } from './reader-text.mjs';
import { clock, drive, markReady } from './reader-trace.mjs';
import { swaps, scoreSwaps } from './reader-swaps.mjs';
import { scroll } from './reader-scroll.mjs';
import { visits, coverage, submissions, inputTiming, pipelineTiming } from './reader-coverage.mjs';
import { calibrate, recordFrames } from './reader-calibration.mjs';

const id = '1790000000920';
const viewport = { width: 2560, height: 1440, deviceScaleFactor: 1 };
const pages = Number(process.env.PAGES ?? 12);
const settleMs = Number(process.env.SETTLE_MS ?? 1800);
assert.ok(Number.isFinite(settleMs) && settleMs >= 0, 'Invalid SETTLE_MS');
const rates = (process.env.RATES || '120').split(',').map(Number);
const engines = (process.env.ENGINES || 'classic,webgpu,webgl2').split(',');
const modes = (process.env.MODES || 'single,double,strip,double-strip').split(',');
const views = (process.env.VIEWS || 'translate,study').split(',');
const codec = process.env.CODEC || 'webp';
let graceMs = 1000 / Number(process.env.HZ ?? 144);
const capture = process.env.CAPTURE !== '0';
const firstPaint = process.env.OPEN === '1';
const fromReady = process.env.FROM_READY === '1';
const replay = process.env.REPLAY === '1';
const paired = process.env.COMPARE_DELIVERY === '1';
const headers = process.env.COMPARE_HEADERS === '1';
assert.ok(!paired || !headers, 'Compare only one delivery change at a time');
const meter = paired || headers || process.env.DELIVERY === '1';
const tail = Number(process.env.TAIL ?? 0);
const count = pages + (modes.includes('double') || modes.includes('double-strip') ? 2 : 1) + tail;
assert.ok(Number.isInteger(tail) && tail >= 0 && count <= 2047, 'Invalid tail or too many page markers');
const thumbs = process.env.THUMBS !== '0';
let cadenceMs;
const pipeline = process.env.PIPELINE === '1';
const probe = pipeline || process.env.SUBMISSIONS === '1';
const repeat = Number(process.env.REPEAT ?? 1);
const rounds = Number(process.env.SWAPS ?? 0);
const pixels = Number(process.env.PIXELS ?? 0);
if (fromReady) assert.ok(!capture && !replay && !pixels && !rounds && !process.env.TEXT, 'FROM_READY needs discrete turns and CAPTURE=0');
if (firstPaint) assert.ok(capture && !pixels && !process.env.TEXT, 'OPEN needs a captured reader trial');
if (replay) assert.ok(!rounds && !pixels && !process.env.TEXT, 'REPLAY needs discrete page turns');
if (pixels) assert.ok(pixels > 0 && Number.isFinite(pixels) && modes.every(m => m === 'strip' || m === 'double-strip') && !rounds && !process.env.TEXT);
if (rounds) assert.ok(capture && !process.env.TEXT && pages >= 2 && Number.isInteger(rounds) && rounds > 0 &&
  views.every(v => v === 'study' || v === 'translate' || v === 'rendered'), 'SWAPS needs capture, lettering and at least three fixture pages');
assert.ok(['webp', 'jpeg'].includes(codec));
assert.ok(engines.every(e => ['classic', 'webgpu', 'webgl2'].includes(e)));
assert.ok(views.every(v => ['off', 'translate', 'study', 'rendered'].includes(v)));
assert.ok(Number.isInteger(repeat) && repeat > 0 && graceMs > 0 && Number.isFinite(graceMs));
for (const mode of modes) {
  assert.ok(['single', 'double', 'strip', 'double-strip'].includes(mode));
  for (const rate of rates) visits({ pages, rate, mode });
}

async function trial(page, origin, { engine, view, mode, rate }, evidence) {
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(({ engine, mode, view, probe, pipeline }) => {
    window.__rxTest = pipeline ? 'pipeline' : probe ? 'frames' : 'geometry';
    const settings = {
      devMode: 1, readerEngineX: engine !== 'classic', readerEngineXBackend: engine, readerMode: mode,
      readerPageZoom: 1, readerFitMode: mode === 'strip' || mode === 'double-strip' ? 'off' : 'height', readerSmoothScroll: false,
      readerCoverOffset: false, readerPageDirection: 'ltr', readerThumbsOpen: false, readerDim: 0,
      readerStudyOriginal: 'text', readerStudyDisplay: 'text', readerView: view === 'rendered' ? 'translate' : view,
      readerTranslateDisplay: view === 'rendered' ? 'image' : 'text',
    };
    for (const [key, value] of Object.entries(settings)) localStorage.setItem('shiori:' + key, JSON.stringify(value));
  }, { engine, mode, view, probe, pipeline });
  const session = await page.createCDPSession(), frames = [];
  if (firstPaint) await recordFrames(session, frames);
  if (fromReady) await page.evaluateOnNewDocument(markReady);
  const opened = performance.now();
  await page.goto(origin + '/reader?g=' + id + '&page=1', { waitUntil: fromReady ? 'domcontentloaded' : 'load' });
  if (!fromReady) await page.waitForFunction(() => getComputedStyle(document.querySelector('#loadingScreen')).display === 'none'
    && !!document.querySelector('#pageCounter')?.textContent, { timeout: 15000 });
  await page.evaluate(() => new Promise((resolve, reject) => {
    const worker = window.inputClock = new Worker('/fixture-worker.js');
    worker.onmessage = () => resolve();
    worker.onerror = e => reject(new Error(e.message));
  }));
  // Stop copying binary socket messages into the debugger as soon as
  // the clock has loaded. The fixture still intercepts late resources.
  if (process.env.INSPECT !== '1') await page._client().send('Network.disable');
  let startAt = null;
  if (fromReady) {
    await page.waitForFunction(() => Number.isFinite(window.readerReady), { timeout: 15000 });
    startAt = await page.evaluate(() => window.readerReady) + settleMs;
  } else await sleep(settleMs);
  const status = () => page.evaluate(() => ({
    engine: window.__rx?.tier.split('/')[0] ?? 'classic',
    losses: window.__rx?.losses ?? 0,
    counter: document.querySelector('#pageCounter').textContent,
  }));
  const start = await status();
  assert.equal(start.engine, engine, 'Requested backend did not start');
  const boxes = await page.evaluate(mode => (mode === 'strip' ? [__rowRect(1)] : mode === 'double-strip' ? [__rowRect(1), __rowRect(2)] : __pageRects())
    .map(({ left, top, width, height }) => ({ left, top, width, height })).sort((a, b) => a.left - b.left), mode);
  assert.equal(boxes.length, mode === 'double' || mode === 'double-strip' ? 2 : 1);
  assert.ok(boxes.every(b => b.width > 0 && Math.abs(b.height / b.width - 3400 / 2400) < 0.01), JSON.stringify(boxes));
  if (pixels) {
    await session.detach();
    const rows = mode === 'double-strip' ? pages / 2 : pages;
    const report = await scroll(page, { pixels, distance: Math.round(rows * boxes[0].height), panel: process.env.PANEL === '1' });
    const end = await status();
    assert.equal(end.engine, engine);
    assert.equal(end.losses, 0);
    assert.deepEqual(page.problems, []);
    return report;
  }
  if (process.env.TEXT) {
    await session.detach();
    const timings = await page.evaluate(textStages, { id, view, mode, box: boxes[0], iterations: Number(process.env.TEXT) });
    assert.deepEqual(page.problems, []);
    return timings;
  }
  const ready = f => f.slots.every((s, i) => s.image === i + 1 && s.text === i + 1);
  let firstCorrectMs;
  if (capture) {
    if (!firstPaint) await recordFrames(session, frames);
    // A counter, an image with known dimensions and even live text can all
    // precede the correct background. Calibrate against the actual pixels.
    const deadline = performance.now() + 10000;
    let initial;
    for (;;) {
      await sleep(100);
      if (frames.length) {
        [initial] = await page.evaluate(decode, { frames: frames.slice(-1), boxes, view, viewport });
        if (ready(initial)) break;
      }
      assert.ok(performance.now() < deadline,
        'Unreadable starting frame ' + JSON.stringify({ initial, boxes, mode, view, engine }));
    }
    if (firstPaint) {
      const startTime = await page.evaluate(() => performance.timeOrigin);
      const early = frames.filter(f => f.time >= startTime);
      firstCorrectMs = null;
      for (let i = 0; i < early.length; i += 16) {
        const samples = await page.evaluate(decode, { frames: early.slice(i, i + 16), boxes, view, viewport });
        const hit = samples.find(ready);
        if (hit) { firstCorrectMs = hit.time - startTime; break; }
      }
    }
    frames.splice(0, frames.length - 1);
  }
  const preparationMs = performance.now() - opened;
  if (rounds) {
    const log = await page.evaluate(swaps, { id, view, rounds, trace: !!process.env.TRACE });
    await session.send('Page.stopScreencast');
    await session.detach();
    const samples = [];
    for (let i = 0; i < frames.length; i += 32) {
      samples.push(...await page.evaluate(decode, { frames: frames.slice(i, i + 32), boxes, view: 'swaps', viewport }));
    }
    assert.deepEqual(await status(), start);
    assert.deepEqual(page.problems, []);
    if (process.env.TRACE) console.log(JSON.stringify({ changes: log, samples }));
    return { stage: 'swaps', firstCorrectMs, ...scoreSwaps(log, samples) };
  }
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  if (replay) {
    await page.mouse.down();
    await page.evaluate(drive, visits({ pages, rate, mode }), true);
    await page.mouse.up();
    await sleep(1800);
    assert.deepEqual(await status(), start, 'Warm-up did not return to the original page');
    if (capture) {
      const [f] = await page.evaluate(decode, { frames: frames.slice(-1), boxes, view, viewport });
      assert.ok(ready(f), 'Warm-up did not return to the original picture and lettering');
      frames.splice(0, frames.length - 1);
    }
  }
  evidence?.start(startAt);
  await page.mouse.down();
  const cadence = process.env.CADENCE === '1';
  const { t0, trace, loaded, ticks } = await page.evaluate(drive, visits({ pages, rate, mode }), false, cadence, startAt);
  await sleep(650);
  evidence?.stop();
  if (capture) await session.send('Page.stopScreencast');
  await page.mouse.up();
  await session.detach();
  const end = await status();
  assert.equal(end.engine, engine);
  assert.equal(end.losses, 0);
  assert.deepEqual(page.problems, []);
  const firstInputMs = t0 + trace[0].sent - await page.evaluate(() => performance.timeOrigin);
  const info = { width: boxes[0].width, height: boxes[0].height, settleMs, preparationMs, firstInputMs, firstCorrectMs, replay,
    returned: start.counter === end.counter };
  if (cadence) info.timing = inputTiming(trace, ticks, t0);
  if (fromReady) {
    info.readyMs = await page.evaluate(() => window.readerReady - performance.timeOrigin);
    info.firstInputLateMs = trace[0].sent;
  }
  if (evidence) Object.assign(evidence, { trace, view, captured: capture ? new Map() : null });
  if (probe && engine !== 'classic') {
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    await page.waitForFunction(() => !!window.__rxDump);
    const { log, failures } = await page.evaluate(() => ({
      log: __rx.log, failures: __rxDump.textEv.filter(e => e[1] === 'decodeFail').length,
    }));
    assert.equal(failures, 0, 'A synthetic page failed to decode');
    assert.ok(log.length, 'Missing X frame log');
    if (pipeline) {
      const events = await page.evaluate(() => ({
        fileLog: __rxDump.fileLog, decodeLog: __rxDump.decodeLog, putLog: __rxDump.putLog,
        queueLog: __rx.queueLog, variant: __rxDump.picKey, evictLog: __rxDump.evictLog, stages: __rx.stages, origin: performance.timeOrigin,
      }));
      info.pipeline = pipelineTiming(events, trace, t0);
      if (process.env.TRACE) console.log(JSON.stringify({ t0, events }));
    }
    if (evidence) evidence.submitted = new Map();
    info.submitted = submissions(log, trace, t0, graceMs, view === 'translate' || view === 'study', 1, evidence?.submitted, loaded, mode);
  }
  if (!capture) return { ...info, lateInputs: trace.filter(v => v.sent >= v.end).length };
  // Decode in batches after collecting the last frame, outside the timed section.
  const samples = [];
  for (let i = 0; i < frames.length; i += 32) {
    const batch = frames.slice(i, i + 32).map(f => ({ ...f, time: f.time - t0 }));
    samples.push(...await page.evaluate(decode, { frames: batch, boxes, view, viewport }));
  }
  const initial = samples.filter(s => s.time < 0).at(-1);
  assert.ok(initial && initial.slots.every((s, i) => s.image === i + 1 && s.text === i + 1),
    'Unreadable starting frame ' + JSON.stringify({ initial, boxes, mode, view, engine }));
  if (process.env.TRACE) console.log(JSON.stringify({ trace, samples }));
  return { ...info, ...coverage(trace, samples, graceMs, cadenceMs, evidence?.captured) };
}

const base = resolve(tmpdir());
const root = await mkdtemp(join(base, 'shiori-reader-bench-'));
let site, desk, library, browser;
try {
  site = await startServer();
  const { origin } = site, token = randomUUID();
  library = await new Library({ dataDir: join(root, 'data'), libraryDir: join(root, 'library') }).open();
  desk = await desktopServer({ library, token: randomUUID(), clients: {
    tokenFor: s => s === origin ? token : null, siteOf: t => t === token ? origin : null, approve: async () => null,
  } });
  browser = await launch();
  const tab = () => openPage(browser, origin, { allow: [desk.url], fixtureWorker: clock });
  if (process.env.CALIBRATE === '1') {
    const page = await tab();
    try {
      await page.goto(origin + '/tasks');
      const timing = await calibrate(page, viewport);
      assert.deepEqual(page.problems, []);
      cadenceMs = timing.baseline.p50ms;
      assert.ok(cadenceMs > 0 && Number.isFinite(cadenceMs), 'No usable callback cadence');
      if (!process.env.HZ) graceMs = cadenceMs;
      const processors = cpus();
      console.log(JSON.stringify({ ...timing, browser: await browser.version(), viewport,
        platform: process.platform, release: release(), cpu: processors[0]?.model, logicalCores: processors.length,
        memoryGiB: Math.round(totalmem() / 2 ** 30), powerMode: process.env.POWER ?? 'unknown' }));
    } finally { await page.close(); }
  }
  const setup = await tab();
  await setup.evaluateOnNewDocument(location => localStorage.setItem('shiori:libraryLocation', JSON.stringify(location)),
    { kind: 'desktop', url: desk.url, token });
  await setup.goto(origin + '/tasks');
  // Keep each browser call short even when generating a long, high-entropy route.
  let fixture;
  for (let first = 1; first <= count; first += 12) {
    const part = await setup.evaluate(seed, { id, first, last: Math.min(first + 11, count), count, thumbs,
      rendered: views.includes('rendered'), codec, detail: process.env.DETAIL === '1', varied: process.env.VARIED === '1' });
    if (!fixture) fixture = part;
    else { fixture.cleanBytes += part.cleanBytes; fixture.metadataBytes += part.metadataBytes; }
  }
  assert.equal((await library.pageList(id)).length, count, 'Fixture did not reach Desktop');
  assert.equal((await library.pageThumbKeys(id)).length, thumbs ? count : 0, 'Wrong initial thumbnail count');
  assert.deepEqual(setup.problems, []);
  console.log(JSON.stringify({ browser: await browser.version(), viewport, fixture, tail, graceMs, capture }));
  if (process.env.STAGES === 'delivery') await delivery({ library, setup, id, count, repeat, headers });
  else if (process.env.STAGES) await stages({ library, setup, id, count, fixtureRoot: join(root, 'library') });
  assert.deepEqual(setup.problems, []);
  await setup.close();
  // An image-less translation intentionally replaces any rendered file.
  // Restore the initial variants between trials in a mixed swap run.
  const original = rounds && views.includes('rendered') && views.length > 1
    ? await library.pageGet(id, 1, undefined, ['translated', 'studyBg']) : null;
  if (meter) await library.files.flush();
  for (let round = 1; round <= repeat && !['only', 'delivery'].includes(process.env.STAGES); round++) {
    for (const rate of rates) for (const view of views) for (const mode of modes) {
      for (const engine of round % 2 ? engines : [...engines].reverse()) {
        for (const enabled of paired || headers ? (round % 2 ? [false, true] : [true, false]) : [true]) {
          if (!thumbs) await library.pageThumbsClear();
          const page = await tab();
          const options = { round, engine, view, mode, rate };
          const run = evidence => trial(page, origin, options, evidence);
          try {
            const result = meter ? await compareDelivery(library, !paired || enabled, run, !headers || enabled) : await run();
            console.log(JSON.stringify({ ...options, ...result }));
          } finally {
            await page.close();
            if (original) {
              const at = { galleryId: id, pageNum: 1 };
              await library.putTranslatedPage(at, original.translated, { job: 'fixture' });
              await library.putPageStudy(at, { bg: original.studyBg, page: original.studyPage, bubbles: original.bubbles }, 'fixture');
            }
          }
        }
      }
    }
  }
} finally {
  await browser?.close();
  await desk?.close();
  site?.server.close();
  library?.close();
  assert.equal(dirname(root), base);
  assert.ok(basename(root).startsWith('shiori-reader-bench-'));
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
