// translate-config.js — translation settings as the server's parameters.
//
// The translation server owns what can be chosen (GET /capabilities): stages, models, options,
// presets and target languages. The app stores the user's choices keyed by the server's
// parameter names (`translateSettings.params`) and never keeps its own copy of those lists.
// This module is pure (no DOM, no network) so the page, the service worker and the tests share
// it: storage migration, the Settings view model, and the config a translation job sends.

export const SETTINGS_SCHEMA = 3;

// ── One-time migration from the pre-capabilities settings ───────────────────────────────────
// Earlier builds stored camelCase fields and filled in their own defaults when sending. The
// migration materializes exactly the config those builds sent, defaults included; like any
// settings saved before schema 3, the result is then moved onto the current defaults. It is
// storage compatibility, not model knowledge; delete it once every client has migrated.
const LEGACY_FIELDS = ['translator', 'targetLang', 'detector', 'detectionSize', 'textThreshold', 'boxThreshold',
  'unclipRatio', 'ocr', 'estimateFontColor', 'estimateOutlineColor', 'inpainter', 'inpaintingSize',
  'inpaintingPrecision', 'maskDilationOffset', 'kernelSize', 'renderer', 'direction', 'alignment', 'fontSizeOffset',
  'fontColor', 'uppercase', 'noHyphenation', 'screenEnabled', 'screenTranslator', 'screenFallback', 'screenPrompt'];
// Fields the app itself decides on every job; never stored as user parameters.
const APP_OWNED = new Set(['study_mode_generation', 'translator.enable_post_translation_check']);

function legacyConfig(ts) {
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

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    const key = prefix + k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key + '.', out);
    else out[key] = v;
  }
  return out;
}

// ── Defaults (schema 3, v1.0.10) ─────────────────────────────────────────────────────────────
// Where settings start: the picks that differ from the server's recommended defaults (everything
// else follows the server), plus the app's own switches. A first-time visitor starts here, and
// settings saved by an earlier version are moved onto them once, keeping every other choice
// (server, target language, …). Picks are checked against the server like any saved choice: one
// it doesn't offer is flagged in Settings.
const DEFAULT_PARAMS = {
  'translator.translator': 'deepseek',
  'ocr.ocr': 'hayai',
  'render.renderer': 'shiori',
  'detector.detection_size': 2560,
  'detector.box_threshold': 0.75,
  'inpainter.inpainting_size': 2048,
  mask_dilation_offset: 40,
  kernel_size: 7,
};
const DEFAULT_SWITCHES = { studyModeGeneration: 'text_only', saveSnapshots: false, keepSnapshotsOnRevert: false };

export function migrateTranslateSettings(ts) {
  if (!ts || typeof ts !== 'object') return { schema: SETTINGS_SCHEMA, ...DEFAULT_SWITCHES, params: { ...DEFAULT_PARAMS } };
  if (ts.schema === SETTINGS_SCHEMA && ts.params && typeof ts.params === 'object') return ts;
  // Schema 2 already keys the picks by the server's parameter names; anything older is legacy.
  const older = ts.schema === 2 && ts.params && typeof ts.params === 'object' ? ts : fromLegacy(ts);
  return { ...older, ...DEFAULT_SWITCHES, schema: SETTINGS_SCHEMA, params: { ...older.params, ...DEFAULT_PARAMS } };
}

function fromLegacy(ts) {
  const params = {};
  for (const [key, value] of Object.entries(flatten(legacyConfig(ts)))) {
    if (!APP_OWNED.has(key)) params[key] = value;
  }
  // Earlier builds sent no prompt when it was blank: keep it blank (left out) rather than
  // letting the server's recommended prompt fill in.
  if (ts.screenEnabled && !ts.screenPrompt) params['translator.content_screen_prompt'] = '';
  const rest = {};
  for (const [key, value] of Object.entries(ts)) if (!LEGACY_FIELDS.includes(key)) rest[key] = value;
  return { ...rest, params };
}

// ── Capabilities helpers ─────────────────────────────────────────────────────────────────────
export function stageOf(caps, id) {
  return (caps?.stages || []).find((s) => s.id === id) || null;
}

function paramSpecs(caps) {
  const specs = new Map();
  for (const stage of caps?.stages || []) {
    if (stage.implementation_param) {
      const impl = stage.implementations.find((i) => i.default) || stage.implementations[0];
      specs.set(stage.implementation_param, { key: stage.implementation_param, type: 'implementation',
        stage: stage.id, default: impl?.id });
    }
    for (const param of stage.params || []) specs.set(param.key, { ...param, stage: stage.id });
  }
  return specs;
}

export function languageTag(caps, code) {
  return (caps?.languages || []).find((l) => l.id === code)?.bcp47 || '';
}

// Pages per translation request for the chosen translator: its declared batching, with the
// user's own cap where the server marks it tunable.
export function batchCap(caps, translator, userCaps = {}) {
  const impl = stageOf(caps, 'translate')?.implementations.find((i) => i.id === translator);
  const batching = impl?.batching;
  if (!batching) return 1;
  const own = parseInt(userCaps?.[translator], 10);
  return Math.max(1, batching.user_tunable && Number.isFinite(own) ? own : batching.default || 1);
}

function setPath(target, path, value) {
  const parts = path.split('.');
  let node = target;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
  node[parts[parts.length - 1]] = value;
}

// The effective parameter values: the user's choices over the server's recommended defaults, with
// a model that isn't offered, or can't run with the others chosen, replaced by one that can.
function effectiveParams(settings, caps) {
  const values = {};
  for (const [key, spec] of paramSpecs(caps)) if (spec.default !== undefined) values[key] = spec.default;
  return fitted({ ...values, ...(migrateTranslateSettings(settings).params || {}) }, caps);
}

// Whether a set of `requires` holds: each named param must have the given value, or one of
// them when a list is given.
function requiresMet(requires, values) {
  return Object.entries(requires || {}).every(([k, v]) => (Array.isArray(v) ? v.includes(values[k]) : values[k] === v));
}

// A model may name, in its own `requires`, the choices it runs with. One chosen that doesn't fit
// the rest, or that the server doesn't offer (this account, or at all now), gives way to its stage's
// default, or the first the server lists, among those that do. The stored choice is left alone, so it
// comes back when the rest fits it, or the server offers it, again.
function fitted(values, caps) {
  for (const stage of caps?.stages || []) {
    const chosen = stage.implementations.find((i) => i.id === values[stage.implementation_param]);
    if (chosen && chosen.available !== false && requiresMet(chosen.requires, values)) continue;
    const fits = stage.implementations.filter((i) => i.available !== false && requiresMet(i.requires, values));
    const next = fits.find((i) => i.default) || fits[0];
    if (next) values[stage.implementation_param] = next.id;
  }
  return values;
}

// The stages the chosen models settle between them (a model's `provides`): stage id → what the
// stage shows in place of a choice of its own.
function providedStages(values, caps) {
  const provided = {};
  for (const stage of caps?.stages || []) {
    Object.assign(provided, stage.implementations.find((i) => i.id === values[stage.implementation_param])?.provides);
  }
  return provided;
}

// The config one translation job sends. Parameters whose `requires` or `applies` aren't met, or
// that are empty where the server says empty means "unset", are left out.
export function buildConfig(ts, caps = null) {
  const settings = migrateTranslateSettings(ts);
  const values = effectiveParams(settings, caps);
  const specs = paramSpecs(caps);
  const config = {};
  for (const [key, value] of Object.entries(values)) {
    const spec = specs.get(key);
    if (spec?.omit_empty && (value === '' || value == null)) continue;
    if (spec && 'omit_when' in spec && value === spec.omit_when) continue;
    if (spec?.requires && !requiresMet(spec.requires, values)) continue;
    if (spec?.applies && !requiresMet(spec.applies, values)) continue;
    setPath(config, key, value);
  }
  setPath(config, 'translator.enable_post_translation_check', false);   // app policy
  config.study_mode_generation = settings.studyModeGeneration || 'disabled';
  return config;
}

// Choices the server doesn't offer (or can't run) and has nothing in place of, so a job can say so
// instead of failing.
export function unavailableChoices(settings, caps) {
  if (!caps) return [];
  const values = effectiveParams(settings, caps);
  const provided = providedStages(values, caps);
  const problems = [];
  for (const stage of caps.stages || []) {
    if (stage.id in provided) continue;   // settled by another stage's model: its own choice isn't read
    const chosen = values[stage.implementation_param];
    const impl = stage.implementations.find((i) => i.id === chosen);
    if (chosen != null && (!impl || !impl.available)) problems.push({ stage: stage.id, value: chosen, reason: impl?.unavailable_reason || 'not offered' });
  }
  return problems;
}

// ── Settings view model ───────────────────────────────────────────────────────────────────────
// App-owned localization for known stages/parameters; anything else shows the server's label.
const STAGE_HEADING_KEYS = { detect: 'tm.detection', ocr: 'tm.ocr', translate: 'tm.translator',
  inpaint: 'tm.inpaint', render: 'tm.appearance' };
const IMPLEMENTATION_LABEL_KEYS = { detect: 'tm.detector', ocr: 'tm.ocr_model', translate: 'tm.engine',
  inpaint: 'tm.inpainter', render: 'tm.renderer' };
const STEP_NAME_KEYS = { detect: 'tm.detector', ocr: 'tm.ocr', translate: 'tm.translator',
  inpaint: 'tm.inpainter', render: 'tm.renderer' };
const PARAM_LABEL_KEYS = {
  'detector.detection_size': 'tm.det_size', 'detector.text_threshold': 'tm.text_thr',
  'detector.box_threshold': 'tm.box_thr', 'detector.unclip_ratio': 'tm.unclip',
  'render.estimate_font_color': 'tm.est_font_color', 'render.estimate_outline_color': 'tm.est_outline_color',
  'translator.target_lang': 'tm.target', 'translator.content_screen_enabled': 'tm.screen_enable',
  'translator.content_screen_translator': 'tm.screen_model',
  'translator.content_screen_fallback_translator': 'tm.screen_fallback',
  'translator.content_screen_prompt': 'tm.screen_prompt', 'inpainter.inpainting_size': 'tm.inpaint_size',
  'inpainter.inpainting_precision': 'tm.precision', mask_dilation_offset: 'tm.mask', kernel_size: 'tm.kernel',
  'render.direction': 'tm.direction', 'render.alignment': 'tm.alignment', 'render.font_size_offset': 'tm.font_offset',
  'render.font_color': 'tm.font_color', 'render.uppercase': 'tm.uppercase', 'render.no_hyphenation': 'tm.no_hyphen',
  'ocr.bubble_ocr': 'tm.bubble_ocr',
  'detector.sound_effects': 'tm.sound_effects', 'detector.font_styles': 'tm.font_styles',
};
export const GROUP_HEADING_KEYS = { screening: 'tm.screening' };

function matchPreset(caps, values) {
  for (const preset of caps?.presets || []) {
    if (Object.entries(preset.values).every(([k, v]) => values[k] === v)) return preset.id;
  }
  return 'custom';
}

// Everything the Settings page draws, from a capabilities document (null: none known).
export function settingsModel(caps, ts) {
  const settings = migrateTranslateSettings(ts);
  if (!caps) return { offline: true, stages: [], presets: [], batching: [], problems: [], values: settings.params };
  const values = effectiveParams(settings, caps);
  const provided = providedStages(values, caps);
  const stages = (caps.stages || []).map((stage) => {
    const chosen = values[stage.implementation_param];
    // A stage another stage's model settles shows that alone; otherwise the models that run with
    // the rest of what is chosen.
    const choices = stage.id in provided
      ? [{ value: chosen, label: provided[stage.id], short: null, version: '', available: true, reason: null }]
      : stage.implementations.filter((i) => requiresMet(i.requires, values)).map((i) => ({
        value: i.id, label: i.label, short: i.short || null, version: i.version || '',
        available: i.available !== false, reason: i.unavailable_reason || null,
      }));
    const known = choices.some((c) => c.value === chosen);
    if (chosen != null && !known) {
      choices.push({ value: chosen, label: String(chosen), short: null, version: '', available: false, reason: 'not offered', missing: true });
    }
    // (A parameter whose `applies` don't hold isn't read with these models, and isn't shown.)
    const params = (stage.params || []).filter((p) => requiresMet(p.applies, values)).map((p) => {
      const choicesFor = p.type === 'language'
        ? (caps.languages || []).map((l) => ({ value: l.id, label: l.label }))
        : (p.choices || []);
      const value = values[p.key];
      const out = { ...p, value, labelKey: PARAM_LABEL_KEYS[p.key] || null, choices: choicesFor };
      if ((p.type === 'enum' || p.type === 'language') && value != null && !choicesFor.some((c) => c.value === value)) {
        out.choices = [...choicesFor, { value, label: String(value), missing: true }];
      }
      if (p.requires) out.inactive = !requiresMet(p.requires, values);
      return out;
    });
    return {
      id: stage.id, label: stage.label, headingKey: STAGE_HEADING_KEYS[stage.id] || null,
      implParam: stage.implementation_param, implLabelKey: IMPLEMENTATION_LABEL_KEYS[stage.id] || null,
      stepKey: STEP_NAME_KEYS[stage.id] || null, value: chosen, choices, params,
    };
  });
  const translate = stageOf(caps, 'translate');
  const batching = (translate?.implementations || []).filter((i) => i.batching?.user_tunable).map((i) => ({
    translator: i.id, label: i.short || i.label, default: i.batching.default,
    value: parseInt(settings.batchCaps?.[i.id], 10) || i.batching.default,
  }));
  return {
    offline: false, stages, values, batching,
    fixed: caps.pipeline === 'fixed',   // the models are the server's own choice, not the person's
    presets: (caps.presets || []).filter((p) => !(p.stage in provided)).map((p) => ({ ...p })),
    preset: matchPreset(caps, values),
    problems: unavailableChoices(settings, caps),
  };
}
