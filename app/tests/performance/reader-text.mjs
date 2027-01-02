// Run inside the current reader, using its fonts, CSS and page dimensions.
// Build a sibling layer on disposable fixture data. Keep all writes out of storage.
export async function textStages({ id, view, mode, box, iterations }) {
  if (!['translate', 'study'].includes(view) || !Number.isInteger(iterations) || iterations < 1) throw Error('Use TEXT with translate or study');
  const api = await import('/app/js/api.js');
  const study = await import('/app/js/reader-study.js');
  const { buildPageLayer } = await import('/app/js/reader-layers.js');
  const list = await api.derived.studyList(id);
  const scene = window.__rx?.measureScene;
  const sample = document.querySelector((scene ? '.rx-layers ' : '') + '.page-wrap[data-feedback-page="1"] .study-text');
  if (!sample || !list[0]?.bubbles.length) throw Error('Missing reference layer');
  const host = sample.closest('.page-wrap').parentElement;
  const url = 'reader-test-measure';
  const stats = {}, now = () => performance.now();
  let glyphs, bytes, bubbles, edited, reference;
  const record = (key, start, i) => {
    const elapsed = now() - start;
    if (i >= 0) (stats[key] ||= []).push(elapsed);
  };
  await document.fonts.ready;
  for (let i = -3; i < iterations; i++) {
    const raw = list[(i + 3) % list.length];
    const json = JSON.stringify(raw);
    const t0 = now(), entry = { ...JSON.parse(json), url };
    record('parse', t0, i);
    const t1 = now();
    await study.loadStudyRecords([id], new Map([[id, [entry]]]));
    record('metadata', t1, i);
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    wrap.style.cssText = 'position:fixed;pointer-events:none;opacity:0;left:0;top:0;width:' + box.width + 'px;height:' + box.height + 'px';
    const t2 = now();
    buildPageLayer(wrap, url, { study: view === 'study', translateDisplay: 'text', mode, pageW: 2400,
      cleanPageDrawn: view === 'study' });
    const layer = wrap.querySelector('.bubble-layer');
    layer.style.setProperty('--pgscale', String(box.width / 2400));
    host.append(wrap);
    record('build', t2, i);
    const t3 = now();
    const texts = [...layer.querySelectorAll('.study-text-content')].filter(el => el.checkVisibility());
    if (texts.length !== entry.bubbles.length || !texts[0].getBoundingClientRect().width) throw Error('Unexpected text layout');
    bubbles = texts.length;
    record('layout', t3, i);
    const t4 = now(), sc = scene?.read(wrap);
    if (scene) {
      record('scene', t4, i);
      if (!sc?.g.length) throw Error('Missing scene');
      glyphs = sc.g.length / 15;
      const t5 = now();
      const copy = structuredClone(sc, { transfer: [sc.g.buffer] });
      record('transfer', t5, i);
      bytes = copy.g.byteLength;
      reference = copy.g;
    }
    const t6 = now();
    const last = texts.at(-1);
    last.textContent = view === 'study' ? '変更' : 'Edit';
    last.getBoundingClientRect();
    record('editLayout', t6, i);
    if (scene) {
      const t7 = now();
      scene.changed(wrap, last);
      const after = scene.read(wrap);
      record('editScene', t7, i);
      if (!after?.g.length) throw Error('Missing edited scene');
      edited = after.g.length / 15;
      const until = after.b.at(-1) * 15;
      if (reference.subarray(0, until).some((v, j) => v !== after.g[j])) throw Error('Unrelated glyphs moved');
      const full = scene.reference(wrap);
      if (after.g.length !== full.g.length || after.g.some((v, j) => v !== full.g[j]) ||
          JSON.stringify(after.keys) !== JSON.stringify(full.keys)) throw Error('Incremental glyphs differ from a fresh layout');
    }
    layer._ro?.disconnect();
    wrap.remove();
    study.forgetStudy([url]);
    if (i % 4 === 0) await new Promise(requestAnimationFrame);
  }
  const percentile = (values, p) => values[Math.ceil(p * values.length) - 1];
  const ms = Object.fromEntries(Object.entries(stats).map(([key, values]) => {
    values.sort((a, b) => a - b);
    return [key, [0.5, 0.95, 0.99].map(p => +percentile(values, p).toFixed(3))];
  }));
  return { stage: 'text', iterations, bubbles, glyphs, bytes, edited, ms };
}
