// package.test.mjs — the installer carries every module the desktop app loads: a file main.js or
// the server imports but the build's file list leaves out runs in development and fails once
// installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const listed = (rel) => build.files.some(f => (f.endsWith('/**') ? rel.startsWith(f.slice(0, -2)) : rel === f));
// A module outside the app's folder ships beside the installed app (in resources/, as the app is resources/app.asar)
// where an extra resource puts it at the same place relative to the app: `from` ../x, `to` x.
const besideApp = (rel) => build.extraResources.some(({ from, to, filter = ['**'] }) => from === `../${to}` && rel.startsWith(`${from}/`)
  && filter.filter((f) => !f.startsWith('!')).some((f) => path.matchesGlob(rel.slice(from.length + 1), f))
  && !filter.filter((f) => f.startsWith('!')).some((f) => path.matchesGlob(rel.slice(from.length + 1), f.slice(1))));
// Loaded from outside the app's folder only in development (main.js: `app.isPackaged ? … : await import(…)`).
const DEVELOPMENT = ['../build/built.mjs'];

test('every module the desktop app loads is in the installer', () => {
  const seen = new Set(), missing = [];
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    if (!listed(rel) && !besideApp(rel)) missing.push(rel);
    // (An import of types only is taken out with the types, and loads nothing.)
    const source = fs.readFileSync(path.join(root, rel), 'utf8').replace(/^\s*(?:import|export) type [^;]*;/gm, '');
    for (const [, spec] of source.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      if (!DEVELOPMENT.includes(next)) visit(next);
    }
    // Files the main process loads by path (preloads, the title bar's page), and what a page loads.
    for (const m of source.matchAll(/path\.join\(here, '([^']+)'\)|<script src="([^"]+)"/g)) visit(m[1] || m[2]);
  };
  visit('main.js');
  assert.ok(seen.size > 5, `followed ${[...seen].join(', ')}`);
  assert.deepEqual(missing, []);
});

// Signed-in sessions are kept on disk encrypted by the operating system: Electron does that only where its
// cookie-encryption fuse is set in the built program, and the build sets that fuse and no other.
// (source-session-at-rest.test.ts reads what such a program leaves on disk.)
test('the build sets the cookie-encryption fuse, and no other', () => {
  assert.deepEqual(build.electronFuses, { enableCookieEncryption: true });
});

// The app runs on the built site (main.js in development, resources/ui once packaged), so each way of
// running or packaging it builds the site first, once, rather than refusing a build that is missing or
// older than its sources: `start` before Electron, the others through the staging script.
test('start, pack, dist and dev-update each build the site first', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  assert.match(scripts.start, /^npm --prefix \.\. run build && node scripts\/start\.mjs$/);
  // (Electron started by a launcher that takes ELECTRON_RUN_AS_NODE out: under it, set by a terminal or runner that is
  // itself built on Electron, the app would run as plain Node and not load.)
  const start = read('scripts/start.mjs');
  assert.ok(/delete env\.ELECTRON_RUN_AS_NODE/.test(start) && start.indexOf('delete env.ELECTRON_RUN_AS_NODE') < start.indexOf('spawn(electron'), 'start clears it before Electron starts');
  for (const name of ['pack', 'dist']) assert.match(scripts[name], /^node scripts\/stage-ui\.mjs && electron-builder /, name);
  const devUpdate = read('scripts/dev-update.mjs');
  assert.ok(devUpdate.indexOf("'stage-ui.mjs'") > 0 && devUpdate.indexOf("'stage-ui.mjs'") < devUpdate.indexOf("'electron-builder'"), 'dev-update stages before it packs');
  const stage = read('scripts/stage-ui.mjs');
  const built = stage.indexOf("spawnSync('npm run build', { cwd: repo");
  assert.ok(built > 0 && built < stage.indexOf('builtSite()', built) && stage.indexOf('builtSite()', built) < stage.indexOf('fs.cpSync('),
    'the staging builds the site, checks it, then copies it');
});
