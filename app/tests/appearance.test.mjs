// appearance.test.mjs — the look chosen in Settings → Appearance (src/lib/appearance.ts keeps it; the
// one page's first script, src/start.js, shows it before the first paint with a copy of the rule a
// classic script can run). Held here: the first script sets what the app would for every stored choice;
// each theme has its tab icon, its typeface's files and a palette for dark and for light; and in every
// palette the words can be read on the grounds they stand on (4.5:1; the brand colour and the words on it
// no worse than Classic's own, where a theme takes Classic's red), a card's tags of every kind among them;
// the two themes have one accent, and Marshmallow's dark greys have no tint, a field lighter than its section.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { brotliDecompressSync } from 'node:zlib';
import { startData, startScript } from '../../build/start.mjs';
import { ROUTES } from '../../src/routes.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(join(repo, file), 'utf8');
const source = read('src/lib/appearance.ts');
const THEMES = source.match(/export const THEMES = \[([^\]]+)\]/)[1].split(',').map((name) => name.trim().replace(/'/g, ''));
const CHOSEN = THEMES.filter((theme) => theme !== 'classic');

// The first script, run on what is stored: what it set on <html>, and the tab's icon.
function started(stored) {
  const icon = { href: 'icons/icon32.png', setAttribute(name, value) { this[name] = value; } };
  const document = {
    documentElement: { dataset: {} }, fonts: [], head: { append() {} },
    createElement: () => ({ setAttribute() {} }), querySelector: (selector) => (selector === 'link[rel="icon"]' ? icon : null),
  };
  vm.runInNewContext(startScript(startData({ routes: ROUTES })), { document, location: new URL('http://site.example/library'), URL, Object, String,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: (key) => stored[key] ?? null }, navigator: { languages: ['en'], language: 'en' },
    requestAnimationFrame: () => {}, setTimeout });
  const { theme, mode } = document.documentElement.dataset;
  return { theme, mode, icon: icon.href };
}
// The same, for the accent alone.
function startedAccent(stored) {
  const document = { documentElement: { dataset: {} }, fonts: [], head: { append() {} }, createElement: () => ({ setAttribute() {} }), querySelector: () => null };
  vm.runInNewContext(startScript(startData({ routes: ROUTES })), { document, location: new URL('http://site.example/library'), URL, Object, String,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: (key) => stored[key] ?? null }, navigator: { languages: ['en'], language: 'en' },
    requestAnimationFrame: () => {}, setTimeout });
  return document.documentElement.dataset.accent;
}

// The accent (temporary, while the themes' brand colour is picked): a third key, shown as data-accent
// under a theme only; its colours are the stylesheet's, one --brand each, and the tab icon's tile is
// the colour the app replaces with it.
test('the first script shows a stored accent as the app does: under a theme, one the app has; each has its colour in the stylesheet', () => {
  const ACCENTS = source.match(/export const ACCENTS = \[([^\]]+)\]/)[1].split(',').map((name) => name.trim().replace(/'/g, ''));
  assert.deepEqual(ACCENTS, ['', 'lightcoral', 'palevioletred', 'crimson', 'classic']);
  assert.ok(source.includes("'shiori-accent'") && read('src/start.js').includes("'shiori-accent'"), 'the key is the same in both');
  for (const accent of ACCENTS.filter(Boolean)) {
    for (const theme of CHOSEN) assert.equal(startedAccent({ 'shiori-theme': theme, 'shiori-accent': accent }), accent, `${theme}, ${accent}`);
    assert.equal(startedAccent({ 'shiori-accent': accent }), undefined, `Classic has no accent but its own (${accent} stored)`);
    assert.match(read('src/styles/themes.css'), new RegExp(`:root\\[data-theme\\]\\[data-accent="${accent}"\\] \\{ --brand: #[0-9a-f]{6}; \\}`), `${accent} has its colour`);
  }
  assert.equal(startedAccent({ 'shiori-theme': 'mochi', 'shiori-accent': 'no-such-accent' }), undefined, 'an accent the app does not have');
  assert.equal(startedAccent({ 'shiori-theme': 'mochi' }), undefined, 'none stored: the theme\'s own');
  const tile = source.match(/const THEME_ICON_TILE = '(#[0-9a-f]{6})'/)[1];
  assert.equal(read('icons/theme.svg').split(tile).length - 1, 1, 'the themes\' icon has the tile colour the app replaces, once');
});

test('the first script shows the stored look as the app does: Classic sets nothing, a theme its name, its mode and its icon', () => {
  assert.deepEqual(THEMES, ['classic', 'marshmallow', 'mochi']);
  for (const key of ["'shiori-theme'", "'shiori-mode'"]) assert.ok(source.includes(key) && read('src/start.js').includes(key), `${key} is the key in both`);
  const classic = { theme: undefined, mode: undefined, icon: 'icons/icon32.png' };
  assert.deepEqual(started({}), classic, 'nothing stored');
  assert.deepEqual(started({ 'shiori-theme': 'classic', 'shiori-mode': 'light' }), classic, 'Classic has no light');
  assert.deepEqual(started({ 'shiori-theme': 'no-such-theme' }), classic, 'a theme the app does not have');
  for (const theme of CHOSEN) {
    const icon = 'icons/theme.svg';   // one for both themes
    assert.deepEqual(started({ 'shiori-theme': theme }), { theme, mode: 'dark', icon }, `${theme}, no mode stored: dark`);
    assert.deepEqual(started({ 'shiori-theme': theme, 'shiori-mode': 'light' }), { theme, mode: 'light', icon });
    assert.deepEqual(started({ 'shiori-theme': theme, 'shiori-mode': 'sepia' }), { theme, mode: 'dark', icon }, 'a mode the app does not have');
    assert.ok(source.includes(`'${icon}'`), 'the app names the icon the same way');
    assert.ok(existsSync(join(repo, icon)), `${icon} is there`);
  }
});

test('every typeface file the page declares is in app/fonts', () => {
  const files = [...read('app/font-init.js').matchAll(/face\('[^']+', [`']([^`']+)[`']/g)].map((m) => m[1]).filter((file) => !file.includes('${'));
  assert.ok(files.length >= 7, 'the themes\' faces are declared');
  for (const file of files) assert.ok(existsSync(join(repo, 'app', 'fonts', `${file}.woff2`)), `${file}.woff2`);
});

// Two facts of a WOFF2 file's font: the longest run of hinting instructions it says it has (maxp), and
// its gasp table's version (none: -1). (The file's directory, then its tables in that order in one
// compressed stream; a table's index in the format's list of names: maxp 4, glyf 10, loca 11, gasp 17.)
function hinting(file) {
  let at = 48;
  const tables = [];
  const base128 = () => { let value = 0; for (;;) { const byte = file[at++]; value = value * 128 + (byte & 127); if (byte < 128) return value; } };
  for (let i = 0, count = file.readUInt16BE(12); i < count; i++) {
    const flags = file[at++], name = flags & 63, version = flags >> 6;
    if (name === 63) at += 4;
    const length = base128();
    tables.push({ name, length: (name === 10 || name === 11 ? version === 0 : version !== 0) ? base128() : length });
  }
  const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
  const table = (name) => { let start = 0; for (const t of tables) { if (t.name === name) return data.subarray(start, start + t.length); start += t.length; } return null; };
  return { instructions: table(4).readUInt16BE(26), gasp: table(17)?.readUInt16BE(0) ?? -1 };
}

// Windows smooths a face's curves up and down as well as sideways only if the face has no hinting
// instructions or its gasp table is of version 1; else small text comes out jagged (M PLUS Rounded 1c
// as it is given out: 46 and version 0). The themes' faces say both.
test('the typefaces of the themes are smoothed both ways: no hinting instructions, and a gasp table that says so', () => {
  const files = [...read('app/font-init.js').matchAll(/face\('(?:Nunito|M PLUS Rounded 1c)', '([^']+)'/g)].map((m) => m[1]);
  assert.equal(files.length, 7);
  for (const file of files) assert.deepEqual(hinting(readFileSync(join(repo, 'app', 'fonts', `${file}.woff2`))), { instructions: 0, gasp: 1 }, file);
});

// A palette: the tokens one block of themes.css sets.
const sheet = read('src/styles/themes.css');
function palette(theme, mode) {
  const head = mode === 'light' ? `:root[data-theme="${theme}"][data-mode="light"]:not([data-reader], [data-frame="reader"]) {`
    : `:root[data-theme="${theme}"]:is([data-mode="dark"], [data-reader], [data-frame="reader"]) {`;
  const at = sheet.indexOf(head);
  assert.ok(at >= 0, `${theme} has a ${mode} palette`);
  const body = sheet.slice(at + head.length, sheet.indexOf('\n}', at));
  return { scheme: /\bcolor-scheme: light;/.test(body) ? 'light' : 'dark', ...Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])) };
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// Classic's own figures for its brand colour (tokens.css): on a surface, and its words on it.
const classic = Object.fromEntries([...read('src/styles/tokens.css').matchAll(/^\s+(--[\w-]+):\s*(#[0-9a-f]{3,6});/gm)].map((m) => [m[1], m[2].length === 4 ? '#' + [...m[2].slice(1)].map((c) => c + c).join('') : m[2]]));
const BRAND = { '--primary': Math.min(4.5, contrast(classic['--primary'], classic['--card'])) };

test('in every palette the words can be read on their grounds', () => {
  // Words, then the grounds they are written on.
  const PAIRS = [
    ['--foreground', ['--background', '--card', '--secondary', '--surface-subtle']],
    ['--muted-foreground', ['--background', '--card', '--secondary']],
    ['--muted-dim', ['--card', '--surface-subtle']],
    ['--muted-faint', ['--card']],
    ['--primary', ['--background', '--card', '--header-ground']],
    ['--destructive', ['--background', '--card']],
    ['--warning', ['--card']],
    // A card's tags: a plain one, an artist's (yellow, as the header's Import is filled), a category's
    // (the brand colour and its words: below).
    ['--tag-foreground', ['--tag-ground']],
    // A female or male tag's mark, coloured, on the plain tag's ground.
    ['--tag-female-mark', ['--tag-ground']],
    ['--tag-male-mark', ['--tag-ground']],
    ['--warning-fill-foreground', ['--warning-fill']],
    ['--tip-foreground', ['--tip-background']],
    ['--tip-muted', ['--tip-background']],
  ];
  for (const theme of CHOSEN) {
    for (const mode of ['dark', 'light']) {
      const tokens = palette(theme, mode);
      // (Where a palette names no yellow fill of its own, the fill is its warning pair: tokens.css.)
      tokens['--warning-fill'] ??= tokens['--warning'];
      tokens['--warning-fill-foreground'] ??= tokens['--warning-foreground'];
      assert.equal(tokens.scheme, mode, `${theme}'s ${mode} palette tells the browser which it is (dark is the document's own)`);
      // The words on the brand colour are white in every palette, as Classic's are (the owner, 2026-12-05):
      // a button's, a category tag's, the page shown among the page buttons.
      assert.equal(tokens['--primary-foreground'], '#ffffff', `${theme} ${mode}: the words on the brand colour`);
      for (const [words, grounds] of PAIRS) {
        for (const ground of grounds) {
          assert.match(tokens[words] ?? '', /^#[0-9a-f]{6}$/, `${theme} ${mode} ${words}`);
          assert.match(tokens[ground] ?? '', /^#[0-9a-f]{6}$/, `${theme} ${mode} ${ground}`);
          const ratio = contrast(tokens[words], tokens[ground]);
          const need = BRAND[words] ?? 4.5;
          assert.ok(ratio >= need, `${theme} ${mode}: ${words} ${tokens[words]} on ${ground} ${tokens[ground]} is ${ratio.toFixed(2)}:1, under ${need.toFixed(2)}`);
        }
      }
    }
  }
});

test('Marshmallow has the accent of Mochi in each mode; its dark surfaces are plain greys, each a step lighter: page, section, field, frame', () => {
  for (const mode of ['dark', 'light']) {
    const [marshmallow, mochi] = [palette('marshmallow', mode), palette('mochi', mode)];
    for (const token of ['--primary', '--primary-foreground', '--ring', '--primary-line']) assert.equal(marshmallow[token], mochi[token], `${mode} ${token}`);
  }
  const dark = palette('marshmallow', 'dark');
  const STEPS = ['--background', '--card', '--surface-subtle', '--input'];
  for (const token of [...STEPS, '--popover', '--secondary', '--border', '--header-ground', '--quiet-ground', '--tag-ground', '--muted-foreground', '--foreground'])
    assert.match(dark[token], /^#([0-9a-f]{2})\1\1$/, `${token} ${dark[token]} is a grey`);
  const light = STEPS.map((token) => luminance(dark[token]));
  for (let i = 1; i < light.length; i++) assert.ok(light[i] > light[i - 1], `${STEPS[i]} is lighter than ${STEPS[i - 1]}`);
  assert.ok(luminance(dark['--quiet-ground']) > luminance(dark['--card']), 'a quiet button is no darker than its section');
});
