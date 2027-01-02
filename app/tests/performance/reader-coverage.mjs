// One visit per scheduled wheel step. A late driver must never move the deadlines
// or shrink the denominator. All timestamps use milliseconds on the same clock.
export function visits({ pages, rate, mode }) {
  const step = mode === 'double' || mode === 'double-strip' ? 2 : 1;
  if (!Number.isInteger(pages) || pages <= 0 || pages % step || pages + step > 2047
    || !(rate > 0 && Number.isFinite(rate))) throw new Error('Invalid page count or rate');
  const count = pages / step;
  const interval = 1000 * step / rate;
  return Array.from({ length: count * 2 }, (_, i) => {
    const back = i >= count;
    const page = 1 + step * (back ? 2 * count - i - 1 : i + 1);
    return { back, page, step, due: i * interval, end: (i + 1) * interval };
  });
}

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}

// Animation callbacks are opportunities for the UI to update. The
// compositor may show the same image across several of these callbacks.
export function inputTiming(trace, ticks, t0) {
  const end = trace.at(-1).due;
  const live = ticks.map(t => t - t0).filter(t => t >= 0 && t <= end);
  const gaps = live.slice(1).map((t, i) => t - live[i]);
  const span = live.at(-1) - live[0];
  return {
    uiCallbacks: live.length,
    uiHz: span > 0 ? 1000 * gaps.length / span : null,
    uiP95ms: percentile(gaps, 0.95),
    dispatchDelayP95ms: percentile(trace.map(v => v.sent - v.due), 0.95),
  };
}

// Static trial, zero-based worker page numbers. Charge the whole spread
// to its least advanced half. Retries cannot undo an earlier completion.
// A drop followed by a new upload can restore a page for the return trip.
function targetProgress({ fileLog, decodeLog, putLog, evictLog = [], queueLog, variant }, trace, t0) {
  const counts = () => ({ noFile: 0, fileOnly: 0, sent: 0, decoded: 0, evicted: 0, uploaded: 0 });
  const forward = counts(), back = counts();
  const names = Object.keys(forward);
  const pairs = { forward: {}, back: {} };
  const events = [];
  for (const [i, at] of fileLog) events.push([at, i, 1]);
  for (const [i, sent, done] of decodeLog) {
    events.push([sent, i, 2]);
    if (Number.isFinite(done)) events.push([done, i, 3]);
  }
  // Replacing a texture can drop and upload at the same clock reading.
  for (const [i, at] of evictLog) events.push([at, i, 4]);
  const first = new Map();
  for (const [i, at] of putLog) {
    events.push([at, i, 5]);
    if (!first.has(i)) first.set(i, at);
  }
  events.sort((a, b) => a[0] - b[0]);
  const state = new Map();
  // Unlike the joint spread result, count missing files per individual
  // page. Replacing the list withdraws only reads that have not started.
  const missing = () => ({ unrequested: 0, withdrawn: 0, queued: 0, reading: 0, posted: 0, discarded: 0 });
  const missingFiles = queueLog ? { forward: missing(), back: missing() } : null;
  const requests = new Map(), pending = new Set();
  let q = 0, next = 0, firstTargetUploadMs = null;
  for (const v of trace) {
    while (next < events.length && events[next][0] < t0 + v.end) {
      const [, i, stage] = events[next++];
      if (stage === 4 || stage > (state.get(i) ?? 0)) state.set(i, stage);
    }
    while (queueLog && q < queueLog.length && queueLog[q][0] < t0 + v.end) {
      const [, pic, action, list] = queueLog[q++];
      if (pic !== variant) continue;
      if (action === 'want') {
        for (const i of pending) requests.set(i, 'withdrawn');
        pending.clear();
        for (const i of list) {
          if (requests.get(i) === 'reading') continue;
          pending.add(i);
          requests.set(i, 'queued');
        }
      } else {
        const [i] = list;
        pending.delete(i);
        requests.set(i, action === 'read' ? 'reading' : action === 'post' ? 'posted' : 'discarded');
      }
    }
    let stage = 5, other = 0, last = -Infinity;
    for (let i = v.page - 1; i < v.page - 1 + v.step; i++) {
      if (missingFiles && !state.has(i)) {
        const leg = v.back ? missingFiles.back : missingFiles.forward;
        leg[requests.get(i) ?? 'unrequested']++;
      }
      const reached = state.get(i) ?? 0;
      stage = Math.min(stage, reached);
      other = Math.max(other, reached);
      last = Math.max(last, first.get(i) ?? Infinity);
    }
    if (v === trace[0] && Number.isFinite(last)) firstTargetUploadMs = last - t0;
    (v.back ? back : forward)[names[stage]] += v.step;
    // Count one spread, independent of which half arrived first. This
    // distinguishes a missing partner from two pages equally far behind.
    if (v.step === 2) {
      const leg = v.back ? pairs.back : pairs.forward;
      const key = names[stage] + '+' + names[other];
      leg[key] = (leg[key] ?? 0) + 1;
    }
  }
  return { firstTargetUploadMs, forward, back, missingFiles, pairs };
}

// Cumulative work since opening, including prefetch outside the trace.
// Join uploads to the corresponding job, not just the page number. A
// discarded decode followed by a retry must not inflate the upload time.
export function pipelineTiming(events, trace, t0) {
  const { fileLog, decodeLog, putLog, stages, origin } = events;
  const limit = trace.at(-1).end;
  const by = ms => {
    const until = t0 + ms;
    return {
      files: fileLog.filter(([, at]) => at <= until).length,
      sent: decodeLog.filter(([, sent]) => sent <= until).length,
      decoded: decodeLog.filter(([, , at]) => at <= until).length,
      uploaded: putLog.filter(([, at]) => at <= until).length,
      textReady: stages.filter(([, times]) => times[3] > 0 && origin + times[3] <= until).length,
    };
  };
  const timing = rows => ({ p50ms: percentile(rows, 0.5), p95ms: percentile(rows, 0.95) });
  const jobs = decodeLog.filter(([, , at]) => at <= t0 + limit);
  const completed = new Map(jobs.map(([i, sent, at]) => [i + '/' + sent, at]));
  const uploadedJobs = new Set();
  const waits = [];
  for (const [i, at, sent] of putLog) {
    const key = i + '/' + sent;
    const done = completed.get(key);
    if (done !== undefined && at <= t0 + limit) {
      waits.push(at - done);
      uploadedJobs.add(key);
    }
  }
  // Count overlap at the actual input. A delayed driver can leave the
  // initial direction active past the scheduled reversal cutoff below.
  const back = trace.find(v => v.back);
  const turn = t0 + (back.sent ?? back.due);
  const crossing = turn > t0 + limit ? null : { uploaded: 0, decodedOnly: 0, unfinished: 0 };
  if (crossing) for (const [i, sent, done] of decodeLog) {
    if (sent >= turn || done <= turn) continue;
    if (uploadedJobs.has(i + '/' + sent)) crossing.uploaded++;
    else if (done <= t0 + limit) crossing.decodedOnly++;
    else crossing.unfinished++;
  }
  const first = fileLog.find(([i]) => i === 0)?.[1];
  const uploaded = putLog.find(([i]) => i === 0)?.[1];
  return {
    beforeInput: by(0), first120ms: by(Math.min(120, limit)), reversal: by(back.due), end: by(limit),
    inFlightAtReversal: crossing,
    promotedDecodes: jobs.filter(job => job[4] === 1).length,
    atDeadline: targetProgress(events, trace, t0),
    firstFileToUploadMs: uploaded !== undefined && first !== undefined ? uploaded - first : null,
    fileRead: timing(fileLog.filter(([, at, ms]) => at <= t0 + limit && Number.isFinite(ms)).map(v => v[2])),
    decodeWorker: timing(jobs.map(v => v[3])), decodeToUpload: timing(waits),
  };
}

// One static gallery per discrete trial. Partition completed pageGet image
// bytes by identity. A request for the right page can fetch the wrong variant.
// Count evidence separately for captured markers and worker submissions.
export function scoreDelivery(files, { trace, view, captured, submitted, prepared = 0, startAt } = {}) {
  const seen = new Set(), targets = new Map();
  const wanted = view === 'off' ? 'blob' : view === 'rendered' ? 'translated' : 'studyBg';
  if (trace) for (const { page, step } of trace) {
    for (let i = 0; i < step; i++) targets.set(page + i, 0);
  }
  let bytes = 0, repeatedBytes = 0, outsideBytes = 0, alternateBytes = 0, requestedBytes = 0;
  let preparedBytes = 0;
  for (const [i, { n, name, size }] of files.entries()) {
    bytes += size;
    const key = n + '/' + name;
    if (seen.has(key)) { repeatedBytes += size; continue; }
    seen.add(key);
    if (!targets.has(n)) outsideBytes += size;
    else if (name !== wanted) alternateBytes += size;
    else {
      targets.set(n, size);
      requestedBytes += size;
      // In a fixed-start run the controller can arm the clock before
      // or after the first deadline. Use the actual completion time.
      if (startAt == null ? i < prepared : files[i].at <= startAt) preparedBytes += size;
    }
  }
  const totals = { reads: files.length, bytes, repeatedBytes };
  if (!trace) return totals;
  function confirmed(credits) {
    if (!credits) return null;
    let inOrderBytes = 0, onTimeBytes = 0;
    for (const [n, onTime] of credits) {
      const size = targets.get(n) || 0;
      inOrderBytes += size;
      if (onTime) onTimeBytes += size;
    }
    return { inOrderBytes, onTimeBytes };
  }
  return { ...totals, outsideBytes, alternateBytes, requestedBytes, preparedBytes, requestedFiles: targets.size,
    missingFiles: [...targets.values()].filter(size => !size).length,
    captured: confirmed(captured), submitted: confirmed(submitted) };
}

// Engine X's frame probe reports the last submitted quads on every render
// tick. This measures renderer progress only. There is no independent ink
// identity in this stream. Do not count it as a captured presentation.
export function submissions(log, trace, t0, graceMs, lettering, first = 1, credited, loaded, mode) {
  const frames = [];
  for (const buf of log) {
    for (let k = 0; k < buf.length;) {
      const time = buf[k++] - t0, count = buf[k++], slots = [];
      k++; // Camera position may have advanced past the last complete draw.
      for (let j = 0; j < count; j++) {
        const page = buf[k++] + 2 - first, picture = buf[k++], glyphs = buf[k++];
        slots.push({ image: picture === 2 ? page : 0, text: !lettering || glyphs ? page : 0,
          placeholder: !picture, unsharp: picture === 1 });
      }
      frames.push({ time, slots });
    }
  }
  // Snapshot the reader's last published loaded-page list before the
  // clock starts. It uses zero-based absolute indices, unlike the trace.
  const initial = loaded == null ? null : new Set(loaded.split(',').filter(Boolean).map(i => Number(i) + 2 - first));
  const { forward, back, reverseMs, landingMs } = coverage(trace, frames, graceMs, undefined, credited, initial);
  const leg = ({ requested, inOrder, onTime, withGrace, longestUnconfirmed, observedPagesPerSecond,
    sampledAfterInput, staleFrames, partialFrames }, start, end) => {
    const ticks = frames.filter(f => f.time >= start && f.time < end);
    const placeholderTicks = ticks.filter(f => f.slots.some(s => s.placeholder)).length;
    const unsharpTicks = ticks.filter(f => f.slots.some(s => s.unsharp)).length;
    return { requested, inOrder, onTime, withGrace, longestUnconfirmed, observedPagesPerSecond,
      sampledAfterInput, staleFrames, partialFrames, ticks: ticks.length, placeholderTicks, unsharpTicks };
  };
  const turn = trace[trace.length / 2].due;
  const out = leg(forward, trace[0].due, turn);
  if (initial) out.atStart = forward.atStart;
  const report = { forward: out, back: leg(back, turn, trace.at(-1).end), reverseMs, landingMs };
  // A short strip row can expose another row below it. Keep the exact
  // viewport score and byte credits intact. Separately check the first
  // row, including both pictures and their text on a paired turn.
  if (mode === 'strip' || mode === 'double-strip') {
    const width = trace[0].step;
    const extra = frames.some(f => f.slots.length > width);
    const leading = extra ? coverage(trace, frames.map(f => ({
      time: f.time, slots: f.slots.slice(0, width),
    })), graceMs) : report;
    report.leadingRow = { forward: leading.forward.onTime, back: leading.back.onTime };
  }
  return report;
}

// Each decoded sample holds the page and lettering identity for *each* visible
// slot. A missing marker has no identity. A held frame cannot satisfy a new visit.
export function coverage(trace, captures, graceMs, cadenceMs, credited, initial) {
  const frames = [...captures].sort((a, b) => a.time - b.time);
  const matches = (v, f) => f.slots.length === v.step && f.slots.every(({ image, text }, i) =>
    image === v.page + i && text === image);
  const changed = frames.filter((f, i) => !i || f.slots.length !== frames[i - 1].slots.length || f.slots.some(({ image, text }, k) =>
    image !== frames[i - 1].slots[k]?.image || text !== frames[i - 1].slots[k]?.text));
  // Index changes by first page once. A long trace can visit each page
  // twice, so the interval and input timestamp still have to match.
  const arrivals = new Map();
  for (const f of changed) {
    const id = f.slots[0]?.image;
    if (!id) continue;
    if (!arrivals.has(id)) arrivals.set(id, []);
    arrivals.get(id).push(f);
  }
  const turn = trace.length / 2;
  function leg(list) {
    const first = list[0].due, end = list.at(-1).end;
    const atStart = initial && !list[0].back
      ? { loaded: { requested: 0, onTime: 0 }, pending: { requested: 0, onTime: 0 } } : null;
    const samples = frames.filter(f => f.time >= first && f.time < end);
    // Keep late but useful pages separate from visits meeting a deadline.
    // Credit a forward-moving subsequence, never an older page after a newer one.
    const ordered = [];
    const byPage = new Map(list.map(v => [v.page, v]));
    let lastDue = -Infinity;
    for (const f of changed) {
      const v = byPage.get(f.slots[0]?.image);
      if (v && f.time >= Math.max(v.due, v.sent) && f.time < end && v.due > lastDue && matches(v, f)) {
        ordered.push(f.time - v.sent);
        // A file may serve both legs. Remember its best qualifying visit once.
        if (credited) for (let i = 0; i < v.step; i++) {
          const n = v.page + i;
          credited.set(n, f.time < v.end || !!credited.get(n));
        }
        lastDue = v.due;
      }
    }
    let onTime = 0, withGrace = 0, noSample = 0, longestUnconfirmed = 0, streak = 0;
    let last = -Infinity, next = 0, sampledAfterInput = 0, staleFrames = 0, partialFrames = 0;
    for (const v of list) {
      const start = Math.max(v.sent, v.due);
      const limit = v.back ? v.end + graceMs : Math.min(end, v.end + graceMs);
      const hit = arrivals.get(v.page)?.find(f => f.time >= start && f.time < limit && matches(v, f));
      const from = next;
      let observed = false;
      while (next < samples.length && samples[next].time < v.end) {
        const f = samples[next++];
        if (f.time < start) continue;
        observed = true;
        const ready = f.slots.filter(s => s.image && s.image === s.text).length;
        if (ready && (ready !== v.step || f.slots.length !== v.step)) partialFrames++;
        else if (ready && !matches(v, f)) staleFrames++;
      }
      if (observed) sampledAfterInput += v.step;
      if (from === next) noSample += v.step;
      if (hit && hit.time > last) { withGrace += v.step; last = hit.time; }
      const timely = hit && hit.time < v.end;
      if (atStart) {
        const whole = initial.has(v.page) && (v.step === 1 || initial.has(v.page + 1));
        const group = whole ? atStart.loaded : atStart.pending;
        group.requested += v.step;
        if (timely) group.onTime += v.step;
      }
      if (timely) { onTime += v.step; streak = 0; }
      else {
        streak += v.step;
        longestUnconfirmed = Math.max(longestUnconfirmed, streak);
      }
    }
    const inOrder = ordered.length * list[0].step, requested = list.length * list[0].step;
    return {
      ...(atStart && { atStart }),
      requested, onTime, withGrace, noSample, sampledAfterInput, staleFrames, partialFrames, longestUnconfirmed, inOrder,
      cadenceCeiling: cadenceMs > 0 ? Math.min(requested, Math.ceil((end - first) / cadenceMs) * list[0].step) : null,
      onTimePct: 100 * onTime / requested, observedPagesPerSecond: 1000 * inOrder / (end - first),
      observedP95ms: percentile(ordered, 0.95),
      observedP50ms: percentile(ordered, 0.5), observedP99ms: percentile(ordered, 0.99),
      samples: samples.length,
      unreadableFrames: samples.filter(f => f.slots.some(s => !s.image || !s.text)).length,
      mismatchedFrames: samples.filter(f => f.slots.some(s => s.image && s.text && s.image !== s.text)).length,
      lateInputs: list.filter(v => v.sent >= v.end).length,
      dispatchP95ms: percentile(list.map(v => v.sent - v.due), 0.95),
    };
  }
  const back = trace.slice(turn), last = trace.at(-1);
  const returning = new Map(back.map(v => [v.page, v]));
  const reversal = changed.find(f => {
    const v = returning.get(f.slots[0]?.image);
    return v && f.time >= Math.max(v.due, v.sent) && f.time < last.end && matches(v, f);
  });
  const landing = changed.find(f => f.time >= Math.max(last.sent, last.due) && matches(last, f));
  return {
    forward: leg(trace.slice(0, turn)), back: leg(back),
    reverseMs: reversal ? reversal.time - back[0].sent : null,
    landingMs: landing ? landing.time - last.sent : null,
  };
}
