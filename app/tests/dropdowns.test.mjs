// dropdowns.test.mjs — the app has two dropdowns, joined and standing, one look, drawn by three components
// and nothing else (src/components/ui/dropdown.ts says which and how they look; the owner, 2026-12-07:
// "there are only 2 types of dropdown in the app ... make sure this never happens where another agent can
// create their own component that doesnt match"). So, in the UI's sources (src/):
//   - Base UI's menus and lists, and any other library's, are used only by those components;
//   - a list to pick from or a menu is never made by hand (role listbox, option, menu, menuitem);
//   - a dropdown's look (its frame's line and shadow, its rows) is never borrowed outside src/components/ui;
//   - the three components draw their lists with dropdown.ts's pieces, none spelled out on their own.
// What they look like once drawn is measured against the page menu's list: ui-dropdowns.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = 'src/components/ui/';
const LISTS = { 'src/components/ui/select.tsx': ['select'], 'src/components/ui/menu.tsx': ['menu', 'context-menu'], 'src/components/ui/listbox.tsx': [] };
// Every source file of the UI, as [path from the repository, its code with its comments taken out].
const sources = readdirSync(join(repo, 'src'), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(tsx?|jsx?|css)$/.test(f.name))
  .map((f) => join(f.parentPath, f.name))
  .map((f) => [f.slice(repo.length + 1).replace(/\\/g, '/'), uncommented(readFileSync(f, 'utf8'))]);
function uncommented(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}
const outsideUi = () => sources.filter(([path]) => !path.startsWith(UI));

test('Base UI\'s menus and lists, and any other library\'s, are used only by the dropdown components', () => {
  const LIST_PARTS = /['"]@base-ui\/react\/(menu|context-menu|menubar|select|combobox|autocomplete|navigation-menu)['"]/g;
  const OTHER_LIBRARIES = /['"](@radix-ui\/[^'"]*|@headlessui\/[^'"]*|react-select|downshift|cmdk|@ariakit\/[^'"]*|react-aria[^'"]*)['"]/;
  const found = [];
  for (const [path, code] of sources) {
    for (const [, part] of code.matchAll(LIST_PARTS)) if (!(LISTS[path] ?? []).includes(part)) found.push(`${path}: @base-ui/react/${part}`);
    if (!path.startsWith(UI) && /['"]@base-ui\/react['"/]/.test(code)) found.push(`${path}: Base UI outside src/components/ui`);
    const other = code.match(OTHER_LIBRARIES);
    if (other) found.push(`${path}: ${other[1]}`);
  }
  assert.deepEqual(found, [], 'a dropdown is Select, Menu or ContextMenu, or Listbox (src/components/ui/dropdown.ts)');
});

test('no list to pick from and no menu is made by hand outside src/components/ui', () => {
  // (The reader's place picker is icons laid round its button, a menu that is no list: it drops nothing.)
  const NOT_A_LIST = new Set(['src/routes/reader/settings.tsx']);
  // (A role given, not one looked for: `[role="menu"]` in a selector is passed over.)
  const ROLE = /(?<![[\w-])role\s*[=:]\s*\{?\s*['"](listbox|option|menu|menuitem|menuitemcheckbox|menuitemradio)['"]/g;
  const found = outsideUi().filter(([path]) => !NOT_A_LIST.has(path))
    .flatMap(([path, code]) => [...code.matchAll(ROLE)].map((m) => `${path}: role="${m[1]}"`));
  assert.deepEqual(found, [], 'draw it with Select, Menu, ContextMenu or Listbox (src/components/ui), or their still specimens (MenuPanel, MenuItemStill)');
});

test('a dropdown\'s look is not borrowed outside src/components/ui', () => {
  // Its frame's line and shadow and its rows' rounding: a list drawn with them elsewhere is a dropdown of its own.
  const LOOK = /(?<![\w-])(list-row|border-list-line|shadow-popover)(?![\w-])/g;
  const found = outsideUi().filter(([path]) => !path.endsWith('.css'))
    .flatMap(([path, code]) => [...code.matchAll(LOOK)].map((m) => `${path}: ${m[1]}`));
  assert.deepEqual(found, []);
});

test('the dropdown components draw their lists with dropdown.ts\'s pieces, none spelled out on their own', () => {
  for (const path of Object.keys(LISTS)) {
    const code = sources.find(([p]) => p === path)?.[1];
    assert.ok(code, `${path} is there`);
    const pieces = code.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/dropdown'/)?.[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]) ?? [];
    for (const piece of ['FRAME', 'ROW', 'LIT', 'STANDING']) assert.ok(pieces.includes(piece), `${path} draws with dropdown.ts's ${piece}`);
    assert.deepEqual([...code.matchAll(/(?<![\w-])(list-row|border-list-line|shadow-popover|\[clip-path:[^\]]*\])/g)].map((m) => m[1]), [], `${path}: its frame, rows and motion are dropdown.ts's`);
  }
});
