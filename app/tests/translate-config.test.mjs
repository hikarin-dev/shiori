// translate-config.test.mjs — settings built from a server's capabilities, and the migration from
// the pre-capabilities settings that must keep every user's translations on the same config.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  migrateTranslateSettings, buildConfig, settingsModel, batchCap, languageTag,
  unavailableChoices, SETTINGS_SCHEMA,
} from '../js/translate-config.js';

const CAPS = JSON.parse(readFileSync(new URL('./fixtures/capabilities.json', import.meta.url), 'utf8'));

// The config the app sent before capabilities existed — copied verbatim as the oracle.
function oldBuildConfig(ts) {
  const target = ts.targetLang || 'ENG';
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    translator: {
      translator: ts.translator || 'sugoi',
      target_lang: target,
      enable_post_translation_check: false,
      ...(ts.screenEnabled ? {
        content_screen_enabled: true,
        content_screen_translator: ts.screenTranslator || 'qwen2',
        content_screen_fallback_translator: ts.screenFallback || 'qwen2',
        content_screen_prompt: ts.screenPrompt || undefined,
      } : {}),
    },
    detector: {
      detector: ts.detector || 'default',
      detection_size: num(ts.detectionSize, 1536),
      text_threshold: num(ts.textThreshold, 0.5),
      box_threshold: num(ts.boxThreshold, 0.7),
      unclip_ratio: num(ts.unclipRatio, 2.3),
    },
    ocr: { ocr: ts.ocr || '48px' },
    inpainter: {
      inpainter: ts.inpainter || 'lama_large',
      inpainting_size: num(ts.inpaintingSize, 1536),
      inpainting_precision: ts.inpaintingPrecision || 'bf16',
    },
    render: {
      renderer: ts.renderer || (target === 'ENG' ? 'manga2eng' : 'default'),
      direction: ts.direction || 'auto',
      alignment: ts.alignment || 'auto',
      font_size_offset: num(ts.fontSizeOffset, 0),
      uppercase: !!ts.uppercase,
      no_hyphenation: !!ts.noHyphenation,
      estimate_font_color: !!ts.estimateFontColor,
      estimate_outline_color: !!ts.estimateOutlineColor,
      ...(ts.fontColor ? { font_color: ts.fontColor } : {}),
    },
    mask_dilation_offset: num(ts.maskDilationOffset, 30),
    kernel_size: num(ts.kernelSize, 5),
    study_mode_generation: ts.studyModeGeneration || 'disabled',
  };
}

const drop = (value) => JSON.parse(JSON.stringify(value));   // what actually goes over the wire

// What the schema-3 defaults set over any older settings; every other choice is kept.
function withDefaults(config) {
  const c = structuredClone(drop(config));
  c.translator.translator = 'deepseek';
  c.ocr.ocr = 'hayai';
  c.render.renderer = 'shiori';
  Object.assign(c.detector, { detection_size: 2560, box_threshold: 0.75 });
  c.inpainter.inpainting_size = 2048;
  Object.assign(c, { mask_dilation_offset: 40, kernel_size: 7, study_mode_generation: 'text_only' });
  return c;
}

const LEGACY = [
  {},
  { serverUrl: 'http://127.0.0.1:5003' },
  { serverUrl: 'https://x.example', serverToken: 't', translator: 'deepseek', targetLang: 'ENG', detector: 'default',
    detectionSize: 2560, textThreshold: 0.5, boxThreshold: 0.75, unclipRatio: 2.3, ocr: 'mocr_fast',
    estimateFontColor: true, inpainter: 'lama_large', inpaintingSize: 2048, inpaintingPrecision: 'bf16',
    maskDilationOffset: 40, kernelSize: 7, renderer: 'shiori_v2', direction: 'auto', alignment: 'auto',
    fontSizeOffset: 0, fontColor: '', uppercase: false, noHyphenation: false, batchCaps: { gemini: 4, chatgpt: 6 },
    priceIn: 1.5, priceOut: 9, studyModeGeneration: 'text_and_image', screenEnabled: false,
    screenTranslator: 'qwen2_big', screenFallback: 'qwen2_big', screenPrompt: 'classify' },
  { translator: 'gemini', screenEnabled: true, screenTranslator: 'qwen2', screenFallback: 'sugoi', screenPrompt: 'p' },
  { translator: 'gemini', screenEnabled: true },
  { targetLang: 'KOR', fontColor: 'FFFFFF:000000', uppercase: true },
  { detectionSize: 'not a number', kernelSize: 3 },
];

test('a migrated user keeps the config the previous app sent, moved onto the current defaults', () => {
  for (const ts of LEGACY) {
    assert.deepEqual(drop(buildConfig(migrateTranslateSettings(ts), CAPS)), withDefaults(oldBuildConfig(ts)), JSON.stringify(ts));
    // Also without a server answer (an older server): the stored picks alone reproduce it.
    assert.deepEqual(drop(buildConfig(migrateTranslateSettings(ts), null)).detector, withDefaults(oldBuildConfig(ts)).detector);
  }
});

test('settings saved before schema 3 move onto the new defaults once, keeping every other choice', () => {
  const saved = { schema: 2, serverUrl: 'https://x.example', serverToken: 't', studyModeGeneration: 'text_and_image',
    saveSnapshots: true, keepSnapshotsOnRevert: true, batchCaps: { gemini: 4 },
    params: { 'translator.translator': 'gemini', 'translator.target_lang': 'KOR', 'ocr.ocr': 'mocr_fast', 'render.uppercase': true } };
  const once = migrateTranslateSettings(saved);
  assert.equal(once.schema, SETTINGS_SCHEMA);
  assert.equal(migrateTranslateSettings(once), once);
  assert.deepEqual([once.studyModeGeneration, once.saveSnapshots, once.keepSnapshotsOnRevert], ['text_only', false, false]);
  assert.equal(once.params['translator.translator'], 'deepseek');
  assert.equal(once.params['ocr.ocr'], 'hayai');
  for (const key of ['serverUrl', 'serverToken', 'batchCaps']) assert.deepEqual(once[key], saved[key], key);
  assert.equal(once.params['translator.target_lang'], 'KOR');
  assert.equal(once.params['render.uppercase'], true);
});

test('migration is idempotent and keeps app-owned fields', () => {
  const ts = LEGACY[2];
  const once = migrateTranslateSettings(ts);
  assert.equal(once.schema, SETTINGS_SCHEMA);
  assert.equal(migrateTranslateSettings(once), once);
  for (const key of ['serverUrl', 'serverToken', 'batchCaps', 'priceIn', 'priceOut']) {
    assert.deepEqual(once[key], ts[key], key);
  }
  for (const key of ['translator', 'detectionSize', 'renderer', 'screenPrompt']) assert.ok(!(key in once), key);
  assert.equal(once.params['detector.detection_size'], 2560);
});

test('a new user starts from the app\'s defaults and the server\'s recommended ones', () => {
  const config = buildConfig(undefined, CAPS);
  const recommended = (stage) => CAPS.stages.find(s => s.id === stage);
  const fresh = migrateTranslateSettings();
  assert.deepEqual([fresh.studyModeGeneration, fresh.saveSnapshots, fresh.keepSnapshotsOnRevert], ['text_only', false, false]);
  assert.equal(config.study_mode_generation, 'text_only');
  assert.equal(config.translator.translator, 'deepseek');
  assert.equal(config.ocr.ocr, 'hayai');
  assert.equal(config.render.renderer, 'shiori');
  assert.equal(config.detector.detection_size, 2560);
  assert.equal(config.detector.detector, recommended('detect').implementations.find(i => i.default).id);
  assert.equal(config.detector.text_threshold, recommended('detect').params.find(p => p.key === 'detector.text_threshold').default);
  assert.ok(!('content_screen_translator' in config.translator), 'options that do not apply are left out');
  assert.deepEqual(unavailableChoices(migrateTranslateSettings(), CAPS), [], 'every first-run pick is on offer');
});

test('settings are drawn from the capabilities document', () => {
  const model = settingsModel(CAPS, migrateTranslateSettings(LEGACY[2]));
  assert.equal(model.offline, false);
  assert.deepEqual(model.stages.map(s => s.id), CAPS.stages.map(s => s.id));
  const ocr = model.stages.find(s => s.id === 'ocr');
  assert.equal(ocr.value, 'hayai');
  assert.equal(ocr.implLabelKey, 'tm.ocr_model');
  assert.ok(ocr.choices.every(c => typeof c.label === 'string' && c.version !== undefined));
  const size = model.stages.find(s => s.id === 'detect').params.find(p => p.key === 'detector.detection_size');
  assert.equal(size.value, 2560);
  assert.equal(size.labelKey, 'tm.det_size');
  assert.equal(model.preset, 'thorough');
  assert.deepEqual(Object.fromEntries(model.batching.map(b => [b.translator, b.value])), { gemini: 4, chatgpt: 6 });
  assert.deepEqual(model.problems, []);
});

test('a model the server no longer offers gives way to one it does, and is back when offered again', () => {
  const trimmed = structuredClone(CAPS);
  const ocr = trimmed.stages.find(s => s.id === 'ocr');
  ocr.implementations = ocr.implementations.filter(i => i.id !== 'hayai');
  const settings = migrateTranslateSettings(LEGACY[2]);
  const stage = settingsModel(trimmed, settings).stages.find(s => s.id === 'ocr');
  const other = ocr.implementations.find(i => i.default)?.id;
  assert.equal(stage.value, other);
  assert.ok(!stage.choices.some(c => c.missing || c.value === 'hayai'));
  assert.equal(buildConfig(settings, trimmed).ocr.ocr, other);
  assert.deepEqual(unavailableChoices(settings, trimmed), []);
  assert.equal(buildConfig(settings, CAPS).ocr.ocr, 'hayai', 'the stored choice is left alone');
  // One the server lists and can't run (e.g. no API key there) gives way too.
  const noKey = structuredClone(CAPS);
  const translate = noKey.stages.find(s => s.id === 'translate');
  translate.implementations.find(i => i.id === 'deepseek').available = false;
  const instead = buildConfig(settings, noKey).translator.translator;
  assert.ok(instead !== 'deepseek' && translate.implementations.find(i => i.id === instead).available);
});

test('with no model left to take its place, a stage is a problem', () => {
  const none = structuredClone(CAPS);
  for (const impl of none.stages.find(s => s.id === 'translate').implementations) impl.available = false;
  const settings = migrateTranslateSettings(LEGACY[2]);
  assert.deepEqual(unavailableChoices(settings, none).map(p => p.stage), ['translate']);
  const empty = structuredClone(CAPS);
  empty.stages.find(s => s.id === 'ocr').implementations = [];
  const choice = settingsModel(empty, settings).stages.find(s => s.id === 'ocr').choices[0];
  assert.ok(choice.missing && !choice.available);
  assert.deepEqual(unavailableChoices(settings, empty).map(p => p.value), ['hayai']);
});

test('a server that chooses the models itself is told apart, and is sent no more than it asks for', () => {
  assert.equal(settingsModel(CAPS, {}).fixed, false);
  const fixed = { ...structuredClone(CAPS), pipeline: 'fixed', presets: [] };
  for (const stage of fixed.stages) {
    stage.implementations = [{ ...(stage.implementations.find(i => i.default && i.available !== false) || stage.implementations.find(i => i.available !== false)), default: true }];
  }
  const model = settingsModel(fixed, migrateTranslateSettings(LEGACY[2]));
  assert.equal(model.fixed, true);
  for (const stage of model.stages) assert.equal(stage.value, fixed.stages.find(s => s.id === stage.id).implementations[0].id);
  assert.deepEqual(model.problems, []);
});

test('without any server answer nothing is offered and saved picks are untouched', () => {
  const settings = migrateTranslateSettings(LEGACY[2]);
  const model = settingsModel(null, settings);
  assert.equal(model.offline, true);
  assert.deepEqual(model.stages, []);
  assert.equal(model.values, settings.params);
});

test('batch caps and language tags come from the server', () => {
  assert.equal(batchCap(CAPS, 'gemini', { gemini: 4 }), 4);
  assert.equal(batchCap(CAPS, 'deepseek', { deepseek: 99 }), 10, 'not user-tunable');
  assert.equal(batchCap(CAPS, 'sugoi', {}), 1);
  assert.equal(batchCap(null, 'gemini', { gemini: 4 }), 1);
  assert.equal(languageTag(CAPS, 'PTB'), 'pt-BR');
  assert.equal(languageTag(null, 'ENG'), '');
});

// A parameter whose `requires` names a list applies when the other param has any value on it:
// bubble OCR goes out only for Hayai with a shiori renderer, and shows inactive otherwise.
test('list-valued requires: bubble OCR only with Hayai and a shiori renderer', () => {
  const caps = { stages: [
    { id: 'ocr', implementation_param: 'ocr.ocr', implementations: [{ id: 'hayai', default: true }, { id: '48px' }],
      params: [{ key: 'ocr.bubble_ocr', type: 'bool', default: false, omit_when: false,
        requires: { 'ocr.ocr': 'hayai', 'render.renderer': ['shiori', 'shiori_v2'] } }] },
    { id: 'render', implementation_param: 'render.renderer',
      implementations: [{ id: 'shiori', default: true }, { id: 'shiori_v2' }, { id: 'manga2eng' }], params: [] },
  ] };
  const ts = (renderer, ocr = 'hayai') => ({ schema: SETTINGS_SCHEMA,
    params: { 'ocr.ocr': ocr, 'render.renderer': renderer, 'ocr.bubble_ocr': true } });
  assert.equal(buildConfig(ts('shiori'), caps).ocr.bubble_ocr, true);
  assert.equal(buildConfig(ts('shiori_v2'), caps).ocr.bubble_ocr, true);
  assert.equal(buildConfig(ts('manga2eng'), caps).ocr.bubble_ocr, undefined);
  assert.equal(buildConfig(ts('shiori', '48px'), caps).ocr.bubble_ocr, undefined);
  const param = (model) => model.stages.find((s) => s.id === 'ocr').params.find((p) => p.key === 'ocr.bubble_ocr');
  assert.equal(param(settingsModel(caps, ts('shiori'))).inactive, false);
  assert.equal(param(settingsModel(caps, ts('manga2eng'))).inactive, true);
});

// ── Models that go together ───────────────────────────────────────────────────────────────────
// A server may offer a detector whose output only its own clean-up and lettering read: it says so
// with `provides`, names the detectors each OCR model runs with in the model's `requires`, and
// marks each option read with only some detectors with `applies`.
function pairedCaps() {
  const caps = drop(CAPS);
  const stage = (id) => caps.stages.find((s) => s.id === id);
  const lines = { 'detector.detector': stage('detect').implementations.map((i) => i.id) };
  const whole = { 'detector.detector': 'whole' };
  stage('detect').implementations.push({ id: 'whole', label: 'Whole texts — with its own clean-up', short: 'Whole',
    version: 'r1', build: 'x', available: true, unavailable_reason: null, default: false,
    provides: { inpaint: 'Its clean-up', render: 'Its lettering' } });
  for (const impl of stage('ocr').implementations) if (impl.id !== 'hayai' && impl.id !== 'mocr_fast') impl.requires = lines;
  for (const s of caps.stages) for (const p of s.params) if (s.id !== 'translate' && p.key !== 'render.uppercase') p.applies = lines;
  stage('detect').params.push({ key: 'detector.sound_effects', label: 'Translate sound effects', type: 'bool', default: false, applies: whole },
    { key: 'detector.font_styles', label: 'Match font styles', type: 'bool', default: true, applies: whole });
  return caps;
}
const withParams = (params) => ({ schema: SETTINGS_SCHEMA, params });

test('a detector that brings its own clean-up and lettering settles those stages', () => {
  const caps = pairedCaps();
  const ts = withParams({ 'detector.detector': 'whole', 'ocr.ocr': '48px', 'inpainter.inpainter': 'lama_large', 'render.renderer': 'shiori' });
  const model = settingsModel(caps, ts);
  const stage = (id) => model.stages.find((s) => s.id === id);
  assert.deepEqual(stage('inpaint').choices.map((c) => c.label), ['Its clean-up']);
  assert.deepEqual(stage('render').choices.map((c) => c.label), ['Its lettering']);
  assert.equal(stage('inpaint').choices[0].value, stage('inpaint').value, 'the one choice is the stage\'s value');
  assert.deepEqual(stage('inpaint').params, [], 'its options are not read, so not shown');
  assert.deepEqual(stage('render').params.map((p) => p.key), ['render.uppercase']);
  assert.deepEqual(stage('detect').params.map((p) => p.key), ['detector.sound_effects', 'detector.font_styles']);
  assert.equal(stage('detect').params[0].labelKey, 'tm.sound_effects');
  assert.deepEqual(model.presets, [], 'presets of a settled stage are not offered');
  assert.deepEqual(model.problems, []);
  // OCR: only the models that run with this detector, and a stored one that doesn't gives way.
  assert.deepEqual(stage('ocr').choices.map((c) => c.value), ['mocr_fast', 'hayai']);
  assert.equal(stage('ocr').value, 'mocr_fast');
  const config = buildConfig(ts, caps);
  assert.equal(config.ocr.ocr, 'mocr_fast');
  assert.deepEqual(config.detector, { detector: 'whole', sound_effects: false, font_styles: true });
  assert.deepEqual(Object.keys(config.inpainter), ['inpainter']);
  assert.equal('mask_dilation_offset' in config, false);
});

test('with another detector everything is as before, and the stored choices are back', () => {
  const caps = pairedCaps();
  const ts = withParams({ 'detector.detector': 'default', 'ocr.ocr': '48px', 'render.renderer': 'shiori' });
  const model = settingsModel(caps, ts), plain = settingsModel(CAPS, ts);
  const stage = (m, id) => m.stages.find((s) => s.id === id);
  assert.equal(stage(model, 'ocr').value, '48px');
  assert.deepEqual(stage(model, 'ocr').choices, stage(plain, 'ocr').choices);
  assert.deepEqual(stage(model, 'inpaint').choices, stage(plain, 'inpaint').choices);
  assert.deepEqual(stage(model, 'detect').params.map((p) => p.key), stage(plain, 'detect').params.map((p) => p.key));
  assert.deepEqual(buildConfig(ts, caps), buildConfig(ts, CAPS));
  assert.equal(model.presets.length, plain.presets.length);
});

test('a settled stage\'s own stored choice is never a problem', () => {
  const caps = pairedCaps();
  const ts = withParams({ 'detector.detector': 'whole', 'ocr.ocr': 'hayai', 'inpainter.inpainter': 'gone' });
  assert.deepEqual(unavailableChoices(ts, caps), []);
  caps.stages.find((s) => s.id === 'inpaint').implementations = [];
  assert.deepEqual(unavailableChoices(ts, caps), []);
  assert.equal(unavailableChoices(withParams({ 'detector.detector': 'default', 'inpainter.inpainter': 'gone' }), caps).length, 1);
});
