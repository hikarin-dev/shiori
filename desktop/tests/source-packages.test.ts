// source-packages.test.ts — the installed sources as the main process reads them (source-library/packages.ts),
// from folders a test lays out as the release job writes them: each file checked against the index's SHA-256
// before it's used, a package of another spec not run, one whose needs this host can't give listed as unavailable
// with the reason and no script to run, and one working folder listed as unreleased.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readInstalled } from '../source-library/packages.ts';
import { HANGS, SCRIPT, manifest, writeIndex, writeWorking } from './fixtures/source-package.ts';

const scratch = mkdtempSync(join(tmpdir(), 'shiori-source-packages-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;
const folder = () => join(scratch, String(++n));
const why = (p: { unavailable: { why: string }[] } | undefined) => p?.unavailable.map((r) => r.why);

test('a package the index lists runs as its files are, each checked against the index', async () => {
  const dir = folder();
  writeIndex(dir, [{ manifest: manifest({ auth: { kind: 'window', unlocks: ['adult'], page: 'https://www.example.org/login', cookies: ['example.org'] } }) },
    { manifest: manifest({ id: 'other', name: 'Other' }), script: HANGS, version: 3 }]);
  const [one, other] = await readInstalled({ index: dir });
  assert.equal(one!.id, 'example');
  assert.equal(one!.version, 1);
  assert.equal(one!.name, 'Example');
  assert.equal(one!.script, SCRIPT);
  assert.equal(one!.manifest!.home, 'https://example.org');
  assert.deepEqual(one!.unavailable, []);
  assert.deepEqual(one!.without.map((r) => r.why), ['sign-in'], 'it runs signed out: signing in is not here yet');
  assert.equal(one!.unreleased, undefined);
  assert.deepEqual([other!.id, other!.version, other!.script, other!.without], ['other', 3, HANGS, []]);
});

test('a file that isn\'t the one the index names, or isn\'t there, is never used', async () => {
  const dir = folder();
  writeIndex(dir, [{ manifest: manifest() }, { manifest: manifest({ id: 'gone' }) }, { manifest: manifest({ id: 'report' }) }]);
  writeFileSync(join(dir, 'packages/example/1/source.js'), `${SCRIPT}// and one line more\n`);
  unlinkSync(join(dir, 'packages/gone/1/manifest.json'));
  writeFileSync(join(dir, 'packages/report/1/report.json'), '{"changed":true}\n');
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script, p.manifest]), [
    ['example', ['files'], undefined, undefined], ['gone', ['files'], undefined, undefined], ['report', ['files'], undefined, undefined]]);
  assert.match(listed[0]!.unavailable[0]!.says, /source\.js isn't the file the index names/);
  assert.match(listed[1]!.unavailable[0]!.says, /manifest\.json is missing/);
});

test('a package of a later minor or another major of the spec isn\'t run, and says it needs an update', async () => {
  const dir = folder();
  writeIndex(dir, [{ manifest: manifest({ id: 'later', spec: '1.9' }) }, { manifest: manifest({ id: 'major', spec: '2.0' }) }]);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script]), [['later', ['spec'], undefined], ['major', ['spec'], undefined]]);
  assert.match(listed[0]!.unavailable[0]!.says, /written for spec 1\.9, and this Shiori Desktop reads 1\.0: it needs an update/);
});

test('one whose needs this host can\'t give is listed as unavailable, with the reason, and has no script to run', async () => {
  const dir = folder();
  const page = { name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] };
  writeIndex(dir, [
    { manifest: manifest({ id: 'pages', pages: [page] }) },
    { manifest: manifest({ id: 'checked', pages: [{ ...page, earns: 'session' }] }) },
    { manifest: manifest({ id: 'newer' }), entry: { needs: ['camera' as 'page'] } },
  ]);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script]), [
    ['pages', ['page'], undefined], ['checked', ['page', 'check'], undefined], ['newer', ['needs'], undefined]]);
  assert.match(listed[0]!.unavailable[0]!.says, /opens pages of its site, which Shiori Desktop can't do yet/);
  assert.match(listed[2]!.unavailable[0]!.says, /"camera"/);
  assert.ok(listed[0]!.manifest, 'its manifest is still read, to show it');
});

test('an index entry that isn\'t the release job\'s, or doesn\'t match its manifest, and a manifest that doesn\'t fit, are refused', async () => {
  const dir = folder();
  writeIndex(dir, [
    { manifest: manifest({ id: 'path' }), entry: { path: 'packages/elsewhere/1/' } },
    { manifest: manifest({ id: 'files' }), entry: { files: { '../index.json': '00', 'manifest.json': '00', 'source.js': '00' } } },
    { manifest: manifest({ id: 'hosts' }), entry: { hosts: ['example.org'] } },
    { manifest: manifest({ id: 'fault', lists: [] }) },
  ]);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script]), [
    ['path', ['index'], undefined], ['files', ['index'], undefined], ['hosts', ['index'], undefined], ['fault', ['manifest'], undefined]]);
  assert.match(listed[3]!.unavailable[0]!.says, /lists has at least 1/);
});

test('the working folder is listed as unreleased, before a package of the same id in the index', async () => {
  const index = folder(), working = folder();
  writeIndex(index, [{ manifest: manifest() }, { manifest: manifest({ id: 'other' }) }]);
  writeWorking(working, manifest({ name: 'Example, as it is being written' }), HANGS);
  const listed = await readInstalled({ index, working });
  assert.deepEqual(listed.map((p) => [p.id, p.name, p.version, p.unreleased ?? false, p.script === HANGS]),
    [['other', 'Example', 1, false, false], ['example', 'Example, as it is being written', null, true, true]]);
  assert.deepEqual((await readInstalled({ working: folder() })).map((p) => [p.unreleased, why(p)]), [[true, ['files']]], 'an empty working folder runs nothing');
});

test('with no folder given there are no sources, and an index that can\'t be read lists none', async () => {
  const warned = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(await readInstalled({}), []);
    assert.deepEqual(await readInstalled({ index: folder() }), []);
    const dir = folder();
    writeIndex(dir, []);
    writeFileSync(join(dir, 'index.json'), '{"format":2,"packages":[]}');
    assert.deepEqual(await readInstalled({ index: dir }), []);
    assert.equal(warned.mock.callCount(), 2);
  } finally { warned.mock.restore(); }
});
