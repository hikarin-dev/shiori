// Warm isolated stages on the same pages as the coverage run. Keep at most
// 24 compressed files at once and close decoded frames immediately.
import { readFile, realpath } from 'node:fs/promises';
import { sep } from 'node:path';
import { percentile, scoreDelivery } from './reader-coverage.mjs';
import { encode } from '../../js/desktop-wire.js';

// Count the large selected pictures served during the whole visit, including
// opening and settling. The same page can legitimately need several variants.
export async function compareDelivery(library, direct, run, compact = true) {
  const get = library.pageGet, files = [];
  const evidence = {
    start(startAt) { this.prepared = files.length; this.startAt = startAt; },
    stop() { this.end = files.length; },
  };
  library.pageGet = async function (gid, n, key, fields, picture, decoderField) {
    const row = await get.call(this, gid, n, key, fields, direct ? picture : undefined, compact ? decoderField : undefined);
    for (const name of ['blob', 'studyBg', 'translated']) {
      const size = row?.[name]?.size;
      if (size) files.push({ n, name, size, at: performance.timeOrigin + performance.now() });
    }
    return row;
  };
  try {
    const result = await run(evidence);
    return { ...result, delivery: { direct, compact, ...scoreDelivery(files.slice(0, evidence.end), evidence) } };
  } finally { delete library.pageGet; }
}

// The library belongs to the disposable server. Omit the server's final
// byte-view callback on control runs to measure ordinary Blob delivery
// through the same socket, with the same records and directory cache.
// For the header comparison keep the byte view on both sides and switch
// only the decoder projection, using the same browser method for both.
export async function delivery({ library, setup, id, count, repeat, headers }) {
  count = Math.min(count, 24);
  await library.files.flush();
  await setup._client().send('Network.disable');
  const get = library.pageGet;
  const p = times => [0.5, 0.95, 0.99].map(q => percentile(times, q));
  try {
    for (let round = 1; round <= repeat; round++) {
      for (const enabled of round % 2 ? [false, true] : [true, false]) {
        const direct = headers || enabled, compact = headers && enabled;
        const service = [];
        library.pageGet = async function (gid, n, key, fields, picture, decoderField) {
          const t = performance.now();
          const rec = await get.call(this, gid, n, key, fields, direct ? picture : undefined, compact ? decoderField : undefined);
          if (gid === id) service.push(performance.now() - t);
          return rec;
        };
        const { elapsed, times, bytes, overhead } = await setup.evaluate(async ({ id, count, headers }) => {
          const api = await import('/app/js/api.js');
          const get = headers ? api.pages.forDecoder : api.pages.get;
          let cursor = 0, bytes = 0, overhead = 0;
          const times = [], start = performance.now();
          await Promise.all(Array.from({ length: 4 }, async () => {
            while (cursor < count * 5) {
              const n = cursor++ % count + 1, at = performance.now();
              const record = await get(id, n, undefined, ['studyBg']);
              if (record.pageNum !== n || !record.studyBg?.size) throw Error('Incorrect page response');
              if (headers) {
                if (record.studyBg.data?.byteLength !== record.studyBg.size) throw Error('Missing decoder bytes');
                overhead += record.studyBg.frameBytes - record.studyBg.size;
              }
              bytes += record.studyBg.size;
              times.push(performance.now() - at);
            }
          }));
          return { elapsed: performance.now() - start, times, bytes, overhead };
        }, { id, count, headers });
        if (times.length !== service.length) throw Error('Unexpected read count');
        console.log(JSON.stringify({ stage: 'delivery', direct, compact, round, reads: times.length,
          headerBytesPerRead: headers ? overhead / times.length : undefined,
          pagesPerSecond: times.length * 1000 / elapsed, MiBPerSecond: bytes * 1000 / elapsed / 2 ** 20,
          serviceMs: p(service), receiptMs: p(times) }));
      }
    }
  } finally { delete library.pageGet; }
}

// Only the runner's disposable fixture opts in. Resolve paths after Desktop
// finishes publishing, verify the bytes, and keep all setup out of timing.
// A just-written, pre-read file is a warm baseline, never a cold SSD result.
async function fixturePaths(library, id, picture, records, root) {
  const dir = await realpath(root), files = [];
  if (!await library.files.folderToRead(id)) throw Error('Missing fixture folder');
  for (const [i, record] of records.entries()) {
    const ref = JSON.parse(library._pageRow(id, i + 1).record)[picture];
    const path = await realpath(library._ownPath(id, ref.$own));
    if (!path.startsWith(dir + sep)) throw Error('Unexpected fixture path');
    if (!(await readFile(path)).equals(new Uint8Array(await record[picture].arrayBuffer()))) {
      throw Error('Fixture bytes differ from Desktop response');
    }
    files.push(path);
  }
  return files;
}

export async function stages({ library, setup, id, count, picture = 'studyBg', fixtureRoot }) {
  count = Math.min(count, 24);
  const limits = [1, 2, 4, 8, 12].filter(n => n <= count);
  function report(stage, parallel, { elapsed, times, bytes }) {
    const seconds = elapsed / 1000;
    console.log(JSON.stringify({ stage, parallel, reads: times.length, pagesPerSecond: times.length / seconds,
      MiBPerSecond: bytes / 2 ** 20 / seconds, p50ms: percentile(times, 0.5), p95ms: percentile(times, 0.95),
      p99ms: percentile(times, 0.99) }));
  }
  const read = (n, fields) => library.pageGet(id, n, undefined, fields);
  if (fixtureRoot) await library.files.flush();
  const records = [];
  for (let n = 1; n <= count; n++) records.push(await read(n, [picture]));
  const paths = fixtureRoot && await fixturePaths(library, id, picture, records, fixtureRoot);
  const expectedBytes = records.reduce((sum, record) => sum + record[picture].size, 0) * 3;
  const local = ['metadata', 'library', 'encode'];
  if (paths) local.unshift('folderWarm');
  for (const parallel of limits) {
    for (const stage of local) {
      let cursor = 0, bytes = 0;
      const times = [], start = performance.now();
      await Promise.all(Array.from({ length: parallel }, async () => {
        while (cursor < count * 3) {
          const i = cursor++ % count, t = performance.now();
          if (stage === 'folderWarm') {
            const file = await readFile(paths[i]);
            bytes += file.byteLength;
          } else if (stage === 'encode') {
            const frame = await encode({ id: i, ok: true, result: records[i] });
            bytes += frame.byteLength;
          } else {
            const record = await read(i + 1, stage === 'metadata' ? [] : [picture]);
            if (stage === 'library') bytes += record[picture].size;
          }
          times.push(performance.now() - t);
        }
      }));
      if ((stage === 'folderWarm' || stage === 'library') && bytes !== expectedBytes) throw Error('Incomplete ' + stage);
      report(stage, parallel, { elapsed: performance.now() - start, times, bytes });
    }
  }

  // Compare delivery with and without the debugger recording WebSocket payloads.
  const measure = async stages => setup.evaluate(async ({ id, count, limits, stages, picture, expectedBytes }) => {
    const api = await import('/app/js/api.js');
    const files = [], results = [];
    for (const stage of stages) for (const parallel of limits) {
      const decoding = stage === 'decode' || stage === 'decodeBytes';
      if (decoding && !globalThis.ImageDecoder) continue;
      let cursor = 0, bytes = 0;
      const times = [], start = performance.now();
      await Promise.all(Array.from({ length: parallel }, async () => {
        while (cursor < count * 3) {
          const i = cursor++ % count, t = performance.now();
          if (!decoding) {
            const direct = stage === 'desktopDecoder';
            const get = direct ? api.pages.forDecoder : api.pages.get;
            const rec = await get(id, i + 1, undefined, [picture]);
            const file = files[i] = rec[picture];
            if (rec.pageNum !== i + 1 || !file?.size || (direct && file.data?.byteLength !== file.size)) {
              throw Error('Unexpected page response in ' + stage);
            }
          } else {
            const file = files[i];
            const data = stage === 'decodeBytes' ? file.data : await file.arrayBuffer();
            const decoder = new ImageDecoder({ data, type: file.type });
            try {
              const { image } = await decoder.decode();
              image.close();
            } finally { decoder.close(); }
          }
          bytes += files[i].size;
          times.push(performance.now() - t);
        }
      }));
      if (bytes !== expectedBytes) throw Error('Incomplete ' + stage);
      results.push({ stage, parallel, elapsed: performance.now() - start, times, bytes });
    }
    return results;
  }, { id, count, limits, stages, picture, expectedBytes });
  for (const r of await measure(['desktopWithInspector'])) report(r.stage, r.parallel, r);
  await setup._client().send('Network.disable');
  for (const r of await measure(['desktop', 'decode', 'desktopDecoder', 'decodeBytes'])) report(r.stage, r.parallel, r);
}
