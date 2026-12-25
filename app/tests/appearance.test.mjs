// appearance.test.mjs — the look chosen in Settings → Appearance (src/lib/appearance.ts keeps it; the
// one page's first script, src/start.js, shows it before the first paint with a copy of the rule a
// classic script can run). Held here: the first script sets every choice the app would for what is stored,
// the first of each when nothing it has is; every theme is its own file and reads nothing of another's;
// the tab's icon is one file, in the default accent; each theme has its typeface's files and a palette for
// dark and for light; in every palette the words can be read on the grounds they stand on (4.5:1), a
// card's tags of every kind among them; and Marshmallow's dark greys have no tint, a field lighter than its section.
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

// The first script, run on what is stored: what it set on <html>.
function started(stored) {
  const document = { documentElement: { dataset: {} }, fonts: [], head: { append() {} }, createElement: () => ({ setAttribute() {} }), querySelector: () => null };
  vm.runInNewContext(startScript(startData({ routes: ROUTES })), { document, location: new URL('http://site.example/library'), URL, Object, String,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: (key) => stored[key] ?? null }, navigator: { languages: ['en'], language: 'en' },
    requestAnimationFrame: () => {}, setTimeout });
  const { frame, ...look } = document.documentElement.dataset;
  return look;
}
// appearance.ts's choices: each one's name, its key and its values.
const list = (name) => source.match(new RegExp(`export const ${name} = \\[([^\\]]+)\\]`))[1].split(',').map((value) => value.trim().replace(/'/g, ''));
const CHOICES = Object.fromEntries([...source.matchAll(/^\s+(\w+): \{ key: '([\w-]+)', values: (\w+) \}/gm)].map((m) => [m[1], { key: m[2], values: list(m[3]) }]));

test('the first script shows the stored look as the app does: every choice set, the first of each where nothing it has is stored', () => {
  assert.deepEqual(Object.keys(CHOICES), ['theme', 'mode', 'accent', 'nav', 'border', 'cover', 'dock']);
  assert.deepEqual(THEMES, ['classic', 'marshmallow', 'mochi']);
  for (const { key } of Object.values(CHOICES)) assert.ok(read('src/start.js').includes(`'${key}'`), `${key} is the key in both`);
  const first = Object.fromEntries(Object.entries(CHOICES).map(([name, { values }]) => [name, values[0]]));
  assert.deepEqual(started({}), first, 'nothing stored');
  for (const [name, { key, values }] of Object.entries(CHOICES)) {
    for (const value of values) assert.deepEqual(started({ [key]: value }), { ...first, [name]: value }, `${name} ${value}`);
    assert.deepEqual(started({ [key]: 'no-such-value' }), first, `a ${name} the app does not have`);
  }
  // Every theme has both modes and takes every accent, bar, border and cover.
  const all = Object.fromEntries(Object.entries(CHOICES).map(([name, { key, values }]) => [key, values.at(-1)]));
  assert.deepEqual(started(all), Object.fromEntries(Object.entries(CHOICES).map(([name, { values }]) => [name, values.at(-1)])));
});

// The accents: one --brand each in the stylesheet, the default Classic's own red; the tab's icon (index.html's,
// appearance.ts's) is drawn in the default accent, its tile the one colour the app replaces with another's.
test('each accent has its colour; the tab\'s icon is one file, its tile the default accent\'s', () => {
  const sheet = read('src/styles/themes.css');
  const brand = Object.fromEntries(CHOICES.accent.values.map((accent) => [accent, sheet.match(new RegExp(`:root\\[data-accent="${accent}"\\] \\{ --brand: (#[0-9a-f]{6}); \\}`))?.[1]]));
  for (const [accent, colour] of Object.entries(brand)) assert.ok(colour, `${accent} has its colour`);
  assert.equal(brand[CHOICES.accent.values[0]], read('src/styles/tokens.css').match(/--primary: (#[0-9a-f]{6});/)[1], 'the default accent is Classic\'s red');
  const icon = source.match(/const ICON = '([^']+)'/)[1];
  const tile = source.match(/const ICON_TILE = '(#[0-9a-f]{6})'/)[1];
  assert.equal(tile, brand[CHOICES.accent.values[0]], 'the icon\'s tile is the default accent');
  assert.ok(read('index.html').includes(`<link rel="icon" href="${icon}"`), 'the page names the same icon');
  assert.equal(read(icon).split(tile).length - 1, 1, 'the icon has the tile colour the app replaces, once');
});

// Every theme stands alone: its file names no other theme and gives no brand colour (the accent's);
// the pieces any theme takes (themes.css) name none.
test('every theme is its own file and reads nothing of another\'s', () => {
  const sheet = read('src/styles/themes.css');
  for (const theme of THEMES) {
    assert.ok(sheet.includes(`@import "./themes/${theme}.css";`), `${theme} is imported`);
    const own = read(`src/styles/themes/${theme}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const other of THEMES.filter((t) => t !== theme)) assert.ok(!own.includes(`"${other}"`), `${theme} names ${other}`);
    assert.doesNotMatch(own, /--(primary|brand|ring|primary-line|primary-tint):/, `${theme} gives no brand colour`);
  }
  assert.doesNotMatch(sheet.replace(/\/\*[\s\S]*?\*\//g, ''), /data-theme="/, 'the pieces any theme takes name no theme');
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
  assert.equal(files.length, 8);
  for (const file of files) assert.deepEqual(hinting(readFileSync(join(repo, 'app', 'fonts', `${file}.woff2`))), { instructions: 0, gasp: 1 }, file);
});

// A palette: the tokens one block of a theme's file sets; the dark one over the app's own (tokens.css),
// as it stands in the page (Classic's dark is the app's own palette and the few tokens it adds).
const blockTokens = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, '#$1$1$2$2$3$3')]));
const tokensCss = read('src/styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
const base = blockTokens(tokensCss.slice(tokensCss.indexOf(':root {'), tokensCss.indexOf('\n}', tokensCss.indexOf(':root {'))));
function palette(theme, mode) {
  const file = read(`src/styles/themes/${theme}.css`);
  const head = mode === 'light' ? `:root[data-theme="${theme}"][data-mode="light"]:not([data-reader], [data-frame="reader"]) {`
    : `:root[data-theme="${theme}"]:is([data-mode="dark"], [data-reader], [data-frame="reader"]) {`;
  const at = file.indexOf(head);
  assert.ok(at >= 0, `${theme} has a ${mode} palette`);
  const body = file.slice(at + head.length, file.indexOf('\n}', at));
  const own = blockTokens(body);
  const tokens = { ...(mode === 'dark' ? base : {}), ...own };
  // (A token that is another's, var(--name), is that one's colour.)
  for (const [name, value] of Object.entries(tokens)) tokens[name] = value.replace(/^var\((--[\w-]+)\)$/, (m, other) => tokens[other] ?? m);
  return { ...tokens, scheme: /\bcolor-scheme: light;/.test(body) ? 'light' : 'dark', own: new Set(Object.keys(own)) };
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('in every palette the words can be read on their grounds', () => {
  // Words, then the grounds they are written on.
  const PAIRS = [
    ['--foreground', ['--background', '--card', '--secondary', '--surface-subtle']],
    ['--muted-foreground', ['--background', '--card', '--secondary']],
    ['--muted-dim', ['--card', '--surface-subtle']],
    ['--muted-faint', ['--card']],
    ['--destructive', ['--background', '--card']],
    ['--warning', ['--card']],
    // A card's tags: a plain one, an artist's (yellow, as the header's Import is filled). (The brand
    // colour and the words on it are the accent's, the owner's pick: not a palette's.)
    ['--tag-foreground', ['--tag-ground']],
    // A female or male tag's mark, coloured, on the plain tag's ground.
    ['--tag-female-mark', ['--tag-ground']],
    ['--tag-male-mark', ['--tag-ground']],
    ['--warning-fill-foreground', ['--warning-fill']],
    ['--tip-foreground', ['--tip-background']],
    ['--tip-muted', ['--tip-background']],
  ];
  for (const theme of THEMES) {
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
          // Classic's dark is the app's first palette, kept as it is (the owner, 2026-12-05): a pair of its
          // first colours stands as it always has; one with a colour given it here is held as every theme's.
          if (theme === 'classic' && mode === 'dark' && !tokens.own.has(words) && !tokens.own.has(ground)) continue;
          const ratio = contrast(tokens[words], tokens[ground]);
          assert.ok(ratio >= 4.5, `${theme} ${mode}: ${words} ${tokens[words]} on ${ground} ${tokens[ground]} is ${ratio.toFixed(2)}:1, under 4.5`);
        }
      }
    }
  }
});

test('Marshmallow\'s dark surfaces are plain greys, each a step lighter: page, section, field, frame', () => {
  const dark = palette('marshmallow', 'dark');
  const STEPS = ['--background', '--card', '--surface-subtle', '--input'];
  for (const token of [...STEPS, '--popover', '--secondary', '--border', '--header-ground', '--quiet-ground', '--tag-ground', '--muted-foreground', '--foreground'])
    assert.match(dark[token], /^#([0-9a-f]{2})\1\1$/, `${token} ${dark[token]} is a grey`);
  const light = STEPS.map((token) => luminance(dark[token]));
  for (let i = 1; i < light.length; i++) assert.ok(light[i] > light[i - 1], `${STEPS[i]} is lighter than ${STEPS[i - 1]}`);
  assert.ok(luminance(dark['--quiet-ground']) > luminance(dark['--card']), 'a quiet button is no darker than its section');
});
