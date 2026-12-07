// library-welcome.browser.mjs — what an empty /library shows (welcome.tsx): the welcome with nothing in
// the library, its Import and the header's (files, or a folder imported whole), the bookmark that floats and, pressed,
// moves and speaks (nothing said before a press), and the "no matches" of a search that finds nothing
// with its way back. Its motions ease registered numbers: nothing of the page goes onto a layer of its
// own for them, at rest or pressed (rule 29, layers.mjs).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { layerWatch } from './layers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser, dir;

// A small PNG of one colour.
function png(r, g, b) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(12, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((8 * 3 + 1) * 12);
  for (let y = 0; y < 12; y++) for (let x = 0; x < 8; x++) raw.set([r, g, b], y * 25 + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-welcome-'));
  const folder = path.join(dir, 'Picked folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, '01.png'), png(220, 80, 120));
  fs.writeFileSync(path.join(folder, '02.png'), png(80, 120, 220));
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'not a page');
});
after(async () => { await browser?.close(); server?.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

const welcome = () => {
  const box = document.querySelector('#grid > [data-empty]');
  if (!box) return null;
  const bubble = box.querySelector('.mascot-bubble');
  return {
    kind: box.dataset.empty,
    title: box.querySelector('h2')?.textContent,
    lines: [...box.querySelectorAll('#libraryWelcomeText > p')].map((p) => p.textContent),
    buttons: [...box.querySelectorAll('button:not(.mascot)')].map((b) => b.textContent),
    said: bubble ? (getComputedStyle(bubble).visibility === 'visible' ? bubble.textContent : '') : null,
    move: box.querySelector('.mascot-move')?.dataset.move ?? null,
  };
};

test('On a phone the bubble stays in the window and the bookmark is a finger\'s size', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('button.mascot'), null, { what: 'the welcome' });
  await page.tap('.mascot');
  await sleep(100);
  const box = await page.evaluate(() => {
    const b = document.querySelector('.mascot-bubble').getBoundingClientRect(), m = document.querySelector('.mascot').getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, width: innerWidth, mascot: [m.width, m.height] };
  });
  assert.ok(box.left >= 0 && box.right <= box.width && box.top >= 0, JSON.stringify(box));
  assert.ok(box.mascot[0] >= 44 && box.mascot[1] >= 44);
  await page.close();
});

test('A search that finds nothing says so, looks round, and clears', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/library?q=nothing-is-called-this`, { waitUntil: 'load' });
  await until(page, () => document.querySelector('#grid > [data-empty]')?.dataset.empty === 'no-match', null, { what: 'no matches' });
  const shown = await page.evaluate(() => {
    const box = document.querySelector('#grid > [data-empty]');
    return { title: box.querySelector('h2').textContent, line: box.querySelector('p').textContent, buttons: [...box.querySelectorAll('button')].map((b) => b.textContent),
      idle: box.querySelector('.mascot-stage').dataset.idle, pressable: !!box.querySelector('button.mascot') };
  });
  assert.deepEqual(shown, { title: 'No matches for “nothing-is-called-this”', line: 'Try another search.', buttons: ['Clear search'], idle: 'look', pressable: false });
  await page.evaluate(() => [...document.querySelectorAll('#grid > [data-empty] button')][0].click());
  await until(page, () => !document.querySelector('#grid > [data-empty="no-match"]') && !new URLSearchParams(location.search).get('q'), null, { what: 'the search cleared' });
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('The bookmark\'s motions put nothing on a layer of its own, at rest or pressed', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/library?q=nothing-is-called-this`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('#grid > [data-empty]'), null, { what: 'no matches' });
  const watch = await layerWatch(page);
  const rest = await watch.read();
  assert.deepEqual(rest.filter((r) => /mascot|h2|p\b/.test(r.who) || r.why.some((w) => /Animation|Overlap/.test(w))), [], 'looking round');
  await page.evaluate(() => [...document.querySelectorAll('#grid > [data-empty] button')][0].click());
  await until(page, () => !!document.querySelector('button.mascot'), null, { what: 'the welcome' });
  for (let i = 0; i < 3; i++) {
    const seen = await watch.during(() => page.click('.mascot'));
    assert.deepEqual({ animated: seen.animated, gained: seen.gained }, { animated: [], gained: [] }, `pressed (${i})`);
  }
  await watch.close();
  await page.close();
});

test('An empty library welcomes, says nothing until the bookmark is pressed, and imports a folder whole', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('#grid > [data-empty]'), null, { what: 'the welcome' });
  assert.deepEqual(await page.evaluate(welcome), {
    kind: 'library', title: 'Your shelf is empty', lines: ['Import comics from your computer to start reading.'],
    buttons: ['Import'], said: '', move: null,
  });

  // Pressed: one of the three moves, and its lines in turn (no Browse here: nothing to browse).
  const said = [];
  for (let i = 0; i < 3; i++) {
    await page.click('.mascot');
    const now = await page.evaluate(welcome);
    assert.ok(['wiggle', 'hop', 'turn'].includes(now.move), `a move (${now.move})`);
    said.push(now.said);
  }
  assert.deepEqual(said, [
    'Hi, I’m Shiori! I’ll keep your place in everything you read.',
    'I can open ZIP, PDF and CBZ files, pictures, and whole folders.',
    'Hi, I’m Shiori! I’ll keep your place in everything you read.',
  ]);
  await until(page, () => getComputedStyle(document.querySelector('.mascot-bubble')).visibility === 'hidden', null, { what: 'quiet again', timeout: 9000 });

  // Import: a pill 40 tall, and a menu of files and a folder; the files' picker is Import's own.
  const pill = await page.$eval('#welcomeImportBtn', (b) => { const r = b.getBoundingClientRect(); return { height: r.height, round: parseFloat(getComputedStyle(b).borderTopLeftRadius) >= r.height / 2 }; });
  assert.deepEqual(pill, { height: 40, round: true });
  await page.click('#welcomeImportBtn');
  const items = await until(page, () => [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent).join('|'), null, { what: 'the menu' });
  assert.equal(items, 'Files|Folder');
  const [files] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')][0].click())]);
  assert.equal(files.isMultiple(), true);
  await files.cancel();

  // The header's Import offers the same two.
  await page.click('#uploadCbzBtn');
  assert.equal(await until(page, () => [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent).join('|'), null, { what: 'the header menu' }), 'Files|Folder');
  // (Its tip, under the pointer still, is held back while the menu is open, as a select's is.)
  await sleep(600);
  assert.equal(await page.evaluate(() => { const el = document.querySelector('.shiori-tip'); return el && getComputedStyle(el).display !== 'none' ? el.textContent : null; }), null);
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[role="menuitem"]'), null, { what: 'the menu closed' });

  await page.click('#welcomeImportBtn');
  await until(page, () => document.querySelectorAll('[role="menuitem"]').length === 2, null, { what: 'the menu again' });
  const [folder] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')][1].click())]);
  assert.equal(await page.$eval('#folderInput', (i) => i.webkitdirectory), true);
  await folder.accept([path.join(dir, 'Picked folder')]);
  await until(page, () => document.querySelectorAll('#grid > .card').length === 1, null, { what: 'the folder imported', timeout: 30000 });
  const card = await page.evaluate(() => document.querySelector('#grid > .card')?.textContent ?? '');
  assert.match(card, /Picked folder/);
  assert.match(card, /2/);
  assert.equal(await page.evaluate(() => !!document.querySelector('#grid > [data-empty]')), false);
  assert.deepEqual(page.problems, []);
  await page.close();
});
