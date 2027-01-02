// check-package.test.ts — a program packed without something it needs stops its build (scripts/check-package.ts).
import { createPackage } from '@electron/asar';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import afterPack, { missingFrom } from '../scripts/check-package.ts';

const write = (root: string, files: Record<string, unknown>) => {
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), typeof data === 'string' ? data : JSON.stringify(data));
  }
};
const APP = {
  'package.json': { dependencies: { updater: '1' }, build: { files: ['main.js', 'server/**', 'package.json'], extraResources: [{ from: 'ui', to: 'ui' }, { from: 'src', to: 'src', filter: ['**/*.ts', '!tests/**'] }] } },
  'main.js': '', 'server/files.js': '',
  'node_modules/updater/package.json': { dependencies: { fs: '1' }, optionalDependencies: { native: '1', 'other-system': '1' } },
  'node_modules/updater/node_modules/fs/package.json': {},
  'node_modules/native/package.json': {}, 'node_modules/native/it.node': '',
};
const BESIDE = { 'ui/index.html': '', 'src/a.ts': '' };

// The app's folder, and a program packed from it without `left`.
async function packed(t: test.TestContext, left: string[] = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-check-package-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const without = (files: Record<string, unknown>) => Object.fromEntries(Object.entries(files).filter(([name]) => !left.some((l) => name.startsWith(l))));
  write(path.join(root, 'desktop'), { ...APP, ...BESIDE, 'src/tests/a.ts': '', 'scripts/not-carried.js': '' });
  write(path.join(root, 'app'), without(APP));
  write(path.join(root, 'out/resources'), { 'app-update.yml': '', ...without(BESIDE) });
  await createPackage(path.join(root, 'app'), path.join(root, 'out/resources/app.asar'));
  return missingFrom(path.join(root, 'out/resources'), path.join(root, 'desktop'));
}

test('a program with everything it needs is missing nothing', async (t) => assert.deepEqual(await packed(t), []));
test('a package only another package needs is missed, as in v1.4.15', async (t) =>
  assert.deepEqual(await packed(t, ['node_modules/updater/node_modules']), ['fs, which node_modules/updater needs']));
test('so is a package for this system, and a native part', async (t) => {
  assert.deepEqual(await packed(t, ['node_modules/native']), ['native, which node_modules/updater needs']);
  assert.deepEqual(await packed(t, ['node_modules/native/it.node']), ['node_modules/native/it.node']);
});
test("so are the app's own files, and those beside it", async (t) =>
  assert.deepEqual(await packed(t, ['server/', 'ui/', 'src/']), ['server/files.js', 'ui/index.html', 'src/a.ts']));
test('each build is checked, and one missing something stops', async () => {
  const { build } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(build.afterPack, 'scripts/check-package.ts');
  assert.equal(typeof afterPack, 'function');
});
