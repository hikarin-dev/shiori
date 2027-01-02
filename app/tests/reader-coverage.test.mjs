import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage, visits, submissions, scoreDelivery, inputTiming, pipelineTiming } from './performance/reader-coverage.mjs';

test('callback timing excludes warm-up and landing and preserves late dispatch', () => {
  const trace = [{ due: 0, sent: 2 }, { due: 40, sent: 54 }];
  assert.deepEqual(inputTiming(trace, [99, 101, 106, 111, 131, 150], 100), {
    uiCallbacks: 4, uiHz: 100, uiP95ms: 20, dispatchDelayP95ms: 14,
  });
  assert.equal(inputTiming(trace, [105], 100).uiHz, null);
  assert.equal(inputTiming(trace, [], 100).uiP95ms, null);
});
import { scoreSwaps } from './performance/reader-swaps.mjs';

const steps = (mode = 'single') => visits({ mode, pages: 4, rate: 100 }).map(v => ({ ...v, sent: v.due }));
const sample = (time, ...pages) => ({ time, slots: pages.map(image => ({ image, text: image })) });

test('pipeline cutoffs share the input clock and only credit the uploaded job after a retry', () => {
  const events = {
    origin: 100, fileLog: [[0, 180, 6], [1, 207, 8]], stages: [[0, [20, 30, 0, 99]], [1, [30, 0, 0, 0]]],
    decodeLog: [[0, 181, 192, 10], [0, 205, 215, 9, 1], [1, 210], [2, 230, 300, 69, 1]],
    putLog: [[0, 219, 205], [2, 305, 230]],
  };
  const timing = pipelineTiming(events, steps(), 200);
  assert.deepEqual(timing.atDeadline.pairs, { forward: {}, back: {} });
  assert.deepEqual(timing.beforeInput, { files: 1, sent: 1, decoded: 1, uploaded: 0, textReady: 1 });
  assert.deepEqual(timing.end, { files: 2, sent: 4, decoded: 2, uploaded: 1, textReady: 1 });
  assert.deepEqual(timing.first120ms, timing.end);
  assert.equal(timing.firstFileToUploadMs, 39);
  assert.equal(timing.decodeToUpload.p50ms, 4);
  assert.equal(timing.decodeWorker.p95ms, 10);
  assert.equal(timing.promotedDecodes, 1);
  const empty = pipelineTiming({ ...events, putLog: [] }, steps(), 200);
  assert.equal(empty.firstFileToUploadMs, null);
  assert.equal(empty.decodeToUpload.p95ms, null);
});

test('decodes crossing the actual reversal are tracked through the deadline by job, including retries', () => {
  const trace = steps();
  const back = trace.find(v => v.back);
  back.sent = 45; // Scheduled at 240, actually sent at 245, trial ends at 280.
  const events = {
    origin: 0, stages: [], fileLog: [],
    decodeLog: [[0, 220, 244], [1, 230, 245], [2, 245, 250],
      [3, 240, 255], [3, 258, 270], [4, 241, 262], [5, 235], [6, 237, 281], [7, 233, 278]],
    putLog: [[3, 275, 258], [4, 280, 241], [7, 281, 233]],
  };
  const timing = pipelineTiming(events, trace, 200);
  assert.deepEqual(timing.inFlightAtReversal, { uploaded: 1, decodedOnly: 2, unfinished: 2 });
  assert.equal(timing.reversal.decoded, 0);
  back.sent = 81;
  assert.equal(pipelineTiming(events, trace, 200).inFlightAtReversal, null);
});

test('image progress uses the slower half, excludes the deadline and follows drops and replacements', () => {
  const events = {
    origin: 100, stages: [], fileLog: [[2, 180], [3, 187], [4, 213], [5, 228]],
    decodeLog: [[2, 181, 191, 9], [3, 192, 216, 23], [4, 218, 225, 6], [5, 229]],
    putLog: [[0, 170], [1, 173], [2, 195], [3, 220], [4, 230], [1, 272]],
    evictLog: [[2, 241], [1, 272]],
  };
  const trace = steps('double-strip');
  trace[0].sent = 25;
  const progress = () => pipelineTiming(events, trace, 200).atDeadline;
  assert.deepEqual(progress(), {
    firstTargetUploadMs: 20, missingFiles: null,
    forward: { noFile: 0, fileOnly: 0, sent: 2, decoded: 2, evicted: 0, uploaded: 0 },
    back: { noFile: 0, fileOnly: 0, sent: 0, decoded: 0, evicted: 2, uploaded: 2 },
    pairs: {
      forward: { 'decoded+uploaded': 1, 'sent+uploaded': 1 },
      back: { 'evicted+uploaded': 1, 'uploaded+uploaded': 1 },
    },
  });
  events.putLog.push([2, 250]);
  assert.equal(progress().back.uploaded, 4);
  assert.deepEqual(progress().pairs.back, { 'uploaded+uploaded': 2 });
  events.putLog = [[2, 151], [3, 171]];
  assert.equal(progress().firstTargetUploadMs, -29);
  events.putLog = [];
  events.decodeLog = [];
  events.fileLog = [[2, 200], [3, 207], [4, 229]];
  events.evictLog = [];
  assert.equal(progress().firstTargetUploadMs, null);
  assert.equal(progress().forward.fileOnly, 2);
  assert.equal(progress().forward.noFile, 2);
  assert.deepEqual(progress().pairs.forward, { 'fileOnly+fileOnly': 1, 'noFile+fileOnly': 1 });
});

test('missing file counts distinguish queue changes, reads and delivery by variant and by page', () => {
  const events = {
    origin: 100, stages: [], fileLog: [[2, 218]], decodeLog: [], putLog: [], variant: 'c',
    queueLog: [
      [150, 'c', 'want', [0, 1, 2, 3, 4]], [180, 'c', 'read', [3]],
      [186, 'c', 'want', [2, 3, 4]], [203, 'c', 'post', [2]], [217, 'o', 'read', [5]],
      [240, 'c', 'read', [4]], [251, 'c', 'post', [3]], [262, 'c', 'read', [1]], [264, 'c', 'discard', [1]],
    ],
  };
  const result = pipelineTiming(events, steps('double-strip'), 200).atDeadline;
  assert.equal(result.forward.noFile, 4);
  assert.deepEqual(result.missingFiles, {
    forward: { unrequested: 1, withdrawn: 0, queued: 1, reading: 1, posted: 0, discarded: 0 },
    back: { unrequested: 0, withdrawn: 1, queued: 0, reading: 0, posted: 1, discarded: 1 },
  });
});

test('the leading row of a short strip is independent of the strict viewport and byte credit', () => {
  const trace = steps('double-strip'), credited = new Map();
  const log = [[
    2, 4, 0, 2, 2, 1, 3, 2, 1, 4, 2, 1, 5, 2, 1,
    22, 3, 0, 4, 2, 1, 5, 2, 0, 6, 2, 1,
    42, 3, 0, 1, 2, 1, 2, 2, 1, 3, 2, 1,
    62, 2, 0, 0, 2, 1, 1, 2, 1,
  ]];
  const score = submissions(log, trace, 0, 4, true, 1, credited, null, 'double-strip');
  assert.equal(score.forward.onTime, 0);
  assert.equal(score.back.onTime, 2);
  assert.deepEqual(score.leadingRow, { forward: 2, back: 2 });
  assert.equal(credited.has(3), false);
  assert.equal(submissions(log, trace, 0, 4, true, 1, undefined, null, 'double').leadingRow, undefined);
});

test('a double strip step requires both pages and both sets of lettering before the deadline', () => {
  const trace = steps('double-strip');
  assert.deepEqual(trace, steps('double'));
  assert.throws(() => visits({ mode: 'double-strip', pages: 3, rate: 120 }));
  const { forward, back } = coverage(trace, [
    sample(2, 3, 4), sample(22, 5), sample(30, 5, 0), sample(42, 3, 4), sample(65, 1, 2),
  ], 4, 6);
  assert.equal(forward.requested, 4);
  assert.equal(forward.onTime, 2);
  assert.equal(back.onTime, 4);
});

test('a fixed first deadline counts prepared bytes independently of when the controller starts', () => {
  const files = [99, 100, 101].map((at, i) => ({ at, n: i + 1, name: 'studyBg', size: 10 }));
  const trial = { trace: steps(), view: 'study', startAt: 100 };
  for (const prepared of [0, 3]) {
    assert.equal(scoreDelivery(files, { ...trial, prepared }).preparedBytes, 20);
  }
});

test('delivery counts each requested file once across reversal and requires a complete matching spread', () => {
  const trace = steps('double'), captured = new Map(), submitted = new Map();
  // Spread 3–4 is late forward and on time on return. 5–6 has partial ink.
  coverage(trace, [sample(21, 3, 4), sample(25, 5, 0), sample(45, 3, 4), sample(65, 1, 2)], 4, 6, captured);
  submissions([[22, 2, 5, 4, 2, 1, 5, 2, 1]], trace, 0, 4, true, 1, submitted);
  const file = (n, name = 'studyBg') => ({ n, name, size: n * 10 });
  const files = [file(1), file(2), file(3), file(4), file(5), file(6), file(4), file(1, 'blob'), file(7)];
  const score = scoreDelivery(files, { trace, captured, submitted, view: 'study', prepared: 3 });
  assert.deepEqual(score, { reads: 9, bytes: 330, repeatedBytes: 40, outsideBytes: 70, alternateBytes: 10,
    requestedBytes: 210, preparedBytes: 60, requestedFiles: 6, missingFiles: 0,
    captured: { inOrderBytes: 100, onTimeBytes: 100 }, submitted: { inOrderBytes: 110, onTimeBytes: 110 } });
});

test('late pictures count only in order and absent evidence stays unknown across display variants', () => {
  const trace = steps(), captured = new Map();
  coverage(trace, [sample(12, 2), sample(16, 3)], 5, 6, captured);
  const files = [{ n: 2, name: 'blob', size: 8 }, { n: 2, name: 'translated', size: 9 },
    { n: 3, name: 'studyBg', size: 10 }];
  const original = scoreDelivery(files, { trace, view: 'off', captured });
  assert.deepEqual(original.captured, { inOrderBytes: 8, onTimeBytes: 0 });
  assert.equal(original.missingFiles, 4);
  assert.equal(original.submitted, null);
  assert.equal(scoreDelivery(files, { trace, view: 'rendered' }).requestedBytes, 9);
  assert.equal(scoreDelivery(files, { trace, view: 'rendered' }).captured, null);
  assert.equal(scoreDelivery(files, { trace, view: 'translate' }).requestedBytes, 10);
  assert.deepEqual(scoreDelivery(files), { reads: 3, bytes: 27, repeatedBytes: 0 });
});

test('the X probe scores the last submitted spread, ignoring camera targets and missing glyphs', () => {
  const trace = steps('double');
  const log = [[101, 2, 2, 12, 2, 1, 13, 2, 0, 119, 2, 2, 12, 2, 1, 13, 2, 1],
    [122, 2, 3, 14, 2, 0, 15, 2, 1, 147, 2, 2, 12, 2, 1, 13, 2, 1]];
  const r = submissions(log, trace, 100, 4, true, 11);
  assert.equal(r.forward.onTime, 2);
  assert.equal(r.back.inOrder, 2);
  assert.equal(r.reverseMs, 7);
  assert.equal(submissions(log, trace, 100, 4, false, 11).forward.onTime, 4);
});

test('forward deadlines split by initial readiness require both halves, including a nonzero gallery offset', () => {
  const trace = steps('double');
  const log = [[101, 2, 2, 12, 2, 1, 13, 2, 1, 122, 2, 3, 14, 2, 1, 15, 2, 0]];
  const result = loaded => submissions(log, trace, 100, 4, true, 11, undefined, loaded);
  const r = result('12,13,14');
  assert.deepEqual(r.forward.atStart, { loaded: { requested: 2, onTime: 2 }, pending: { requested: 2, onTime: 0 } });
  assert.equal(r.back.atStart, undefined);
  assert.equal(result('').forward.atStart.pending.requested, 4);
  assert.equal(result(undefined).forward.atStart, undefined);
});

test('swap timing rejects mixed revisions, late shots and retained lettering over an original', () => {
  const log = [{ at: 0, type: 'live', off: false, revision: 3 }, { at: 100, type: 'off', off: true, revision: 1 },
    { at: 200, type: 'on', off: false, revision: 1 }];
  const shot = (time, image, text, original = false) => ({ time, slots: [{ image, text, original }] });
  const r = scoreSwaps(log, [shot(5, 3, 1), shot(14, 3, 3), shot(110, 1, 1, true), shot(120, 1, 0, true), shot(800, 1, 1)]);
  assert.deepEqual(r.live.times, [14]);
  assert.deepEqual(r.off.times, [20]);
  assert.equal(r.mixed, 2);
  assert.deepEqual(r.misses, [2]);
});

test('switching between stored lettering and Study requires a new matching variant', () => {
  const log = [{ at: 0, type: 'toStudy', off: false, revision: 1, rendered: false },
    { at: 100, type: 'toRendered', off: false, revision: 1, rendered: true }];
  const shot = (time, rendered, original = false) =>
    ({ time, slots: [{ image: 1, text: original ? 0 : 1, original, rendered }] });
  const r = scoreSwaps(log, [shot(-1, true), shot(2, true), shot(6, false, true), shot(14, false), shot(120, false)]);
  assert.deepEqual(r.toStudy.times, [14]);
  assert.deepEqual(r.toRendered.times, [null]);
  assert.equal(r.originalFlashes, 1);
  assert.deepEqual(r.misses, [1]);
});

test('a held shot cannot confirm a swap and partial lettering cannot confirm the original', () => {
  const log = [{ at: 0, type: 'off', off: true, revision: 1 }, { at: 50, type: 'on', off: false, revision: 1 },
    { at: 100, type: 'off', off: true, revision: 1 }];
  const shot = (time, original = false, hasInk = !original) =>
    ({ time, slots: [{ image: 1, text: original ? 0 : 1, original, hasInk }] });
  const r = scoreSwaps(log, [shot(-1), shot(55), shot(10), shot(105, true, true), shot(120, true)]);
  assert.deepEqual(r.misses, [0, 1]);
  assert.deepEqual(r.off.times, [null, 20]);
  assert.equal(r.mixed, 1);
});

test('grey strip rows count as placeholders even when repeated, separate from an unobserved tick', () => {
  const log = [[1, 1, 0, 1, 0, 0, 2, 1, 0, 1, 0, 0, 5, 1, 0, 1, 2, 1, 40, 1, 0, 3, 0, 0]];
  const r = submissions(log, steps('strip'), 0, 5, true);
  assert.equal(r.forward.ticks, 3);
  assert.equal(r.forward.placeholderTicks, 2);
  assert.equal(r.forward.onTime, 1);
  assert.equal(r.back.ticks, 1);
  assert.equal(r.back.placeholderTicks, 1);
  assert.equal(r.back.inOrder, 0);
});

test('a lower resolution submission is distinct from a missing page and a sharp arrival', () => {
  const log = [[2, 1, 0, 1, 1, 1, 14, 1, 0, 2, 1, 1, 16, 1, 0, 2, 2, 1, 33, 1, 0, 4, 0, 0]];
  const { forward } = submissions(log, steps('strip'), 0, 5, true);
  assert.equal(forward.onTime, 1);
  assert.equal(forward.inOrder, 1);
  assert.equal(forward.placeholderTicks, 1);
  assert.equal(forward.unsharpTicks, 2);
});

test('the coverage denominator includes delayed inputs and distinguishes old, partial and missing observations', () => {
  const trace = steps('double');
  trace[0].sent = 9;
  const r = coverage(trace, [sample(4, 1, 2), sample(21, 3, 4), sample(32, 5, 0),
    sample(38, 5, 6), sample(42, 5, 6)], 6, 1000 / 60);
  assert.equal(r.forward.noSample, 0);
  assert.equal(r.forward.sampledAfterInput, 2);
  assert.equal(r.forward.staleFrames, 1);
  assert.equal(r.forward.partialFrames, 1);
  assert.equal(r.forward.onTime, 2);
  assert.equal(r.back.sampledAfterInput, 2);
  assert.equal(r.back.staleFrames, 1);
  assert.equal(r.back.noSample, 2);
  assert.equal(coverage(steps(), [], 6, 1000 / 60).forward.cadenceCeiling, 3);
});

test('a late picture after the turn cannot be credited before the reverse input was sent', () => {
  const trace = steps();
  trace[4].sent = 54;
  trace[5].sent = 55;
  const r = coverage(trace, [sample(43, 4), sample(56, 4), sample(58, 3)], 6);
  assert.equal(r.back.inOrder, 1);
  assert.equal(r.back.onTime, 1);
  assert.equal(r.reverseMs, 4);
  assert.equal(r.back.sampledAfterInput, 1);
});

test('each visit has its own deadline and reversal gives the same page a new visit', () => {
  const trace = steps();
  assert.deepEqual(trace.map(v => v.page), [2, 3, 4, 5, 4, 3, 2, 1]);
  const r = coverage(trace, trace.map(v => sample(v.due + 9, v.page)), 5);
  assert.equal(r.forward.onTime, 4);
  assert.equal(r.back.onTime, 4);
  assert.equal(r.reverseMs, 9);
  assert.equal(r.landingMs, 9);
});

test('holding a frame through reversal cannot earn repeat credit, even with no blank samples', () => {
  const r = coverage(steps('strip'), [sample(-1, 1), sample(24, 4), sample(35, 4), sample(41, 4), sample(56, 3), sample(108, 1)], 4);
  assert.equal(r.forward.onTime, 1);
  assert.equal(r.back.onTime, 1);
  assert.equal(r.forward.noSample, 2);
  assert.equal(r.forward.unreadableFrames, 0);
  assert.equal(r.reverseMs, 16);
  assert.equal(r.landingMs, 38);
});

test('a late event keeps its original deadline, a later capture can meet only the grace period', () => {
  const trace = steps();
  trace[0].sent = 11;
  const r = coverage(trace, [sample(12, 2), sample(23, 3), sample(24, 4), sample(71, 1)], 4);
  assert.equal(r.forward.onTime, 1);
  assert.equal(r.forward.withGrace, 3);
  assert.equal(r.forward.lateInputs, 1);
  assert.equal(r.forward.longestUnconfirmed, 2);
  assert.equal(r.landingMs, 1);
});

test('both pages and their lettering must match together in a spread', () => {
  const trace = steps('double');
  const wrong = sample(21, 5, 6);
  wrong.slots[1].text = 4;
  const r = coverage(trace, [sample(1, 3, 0), wrong, sample(48, 3, 4), sample(66, 2, 1)], 4);
  assert.equal(r.forward.requested, 4);
  assert.equal(r.forward.onTime, 0);
  assert.equal(r.forward.unreadableFrames, 1);
  assert.equal(r.forward.mismatchedFrames, 1);
  assert.equal(r.back.onTime, 2);
  assert.equal(r.landingMs, null);
  assert.throws(() => visits({ mode: 'double', pages: 3, rate: 120 }));
});

test('late pictures that still advance in order count separately from meeting a deadline', () => {
  const trace = steps();
  const r = coverage(trace, [sample(17, 2), sample(31, 4), sample(33, 3), sample(43, 5), sample(82, 1)], 4);
  assert.equal(r.forward.onTime, 0);
  assert.equal(r.forward.withGrace, 1);
  assert.equal(r.forward.inOrder, 2);
  assert.equal(r.forward.observedPagesPerSecond, 50);
  assert.equal(r.forward.observedP95ms, 17);
  assert.equal(r.back.withGrace, 1);
  assert.equal(r.back.inOrder, 0);
});
