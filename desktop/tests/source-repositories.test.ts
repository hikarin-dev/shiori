// source-repositories.test.ts — the repositories a person adds and the sources installed from them
// (source-library/repositories.ts), over folders laid out as the release job writes them, answered by a made-up web:
// where an address leads; an index that isn't one; installing, each file checked against the index first and read back
// by packages.ts; an update, asking about a site it newly reaches; what can't run here refused, the version there
// kept; a repository that can't be read; and removing each.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readInstalled } from '../source-library/packages.ts';
import { indexAddresses, sourceRepositories, type Answer, type State } from '../source-library/repositories.ts';
import { SCRIPT, manifest, writeIndex, type Made } from './fixtures/source-package.ts';

const scratch = mkdtempSync(join(tmpdir(), 'shiori-source-repositories-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;

const HOME = 'https://sources.example.org/all/';
const INDEX = `${HOME}index.json`;
// A web with one repository at HOME, of the packages `publish` last wrote, and the app's store of repositories.
function made(packages: Made[]) {
  const web = join(scratch, `web-${++n}`), dir = join(scratch, `app-${n}`);
  const asked: string[] = [], changed: string[][] = [], removing: string[] = [];
  const o = { down: false };
  const publish = (next: Made[]) => writeIndex(web, next);
  publish(packages);
  const repositories = sourceRepositories({
    dir, changed: (ids) => changed.push(ids), removing: async (id) => { removing.push(id); },
    async fetch(url, init) {
      asked.push(url);
      assert.equal(init.credentials, 'omit');
      if (o.down) throw new Error('no network');
      const file = url.startsWith(HOME) ? join(web, url.slice(HOME.length)) : '';
      return file && existsSync(file) ? new Response(readFileSync(file)) : new Response('', { status: 404 });
    },
  });
  const installed = async () => readInstalled({ index: await repositories.folder() });
  return { web, dir, asked, changed, removing, o, publish, repositories, ask: repositories.ask, installed };
}
const stateOf = (answer: Answer): State => { assert.ok(answer.ok, JSON.stringify(answer)); return answer.state; };
const codeOf = (answer: Answer) => (answer.ok ? 'ok' : answer.code);

test('where the address a person writes leads', () => {
  const raw = 'https://raw.githubusercontent.com/someone/sources';
  assert.deepEqual(indexAddresses(' https://github.com/someone/sources '), [`${raw}/repo/index.json`, `${raw}/HEAD/index.json`]);
  assert.deepEqual(indexAddresses('github.com/someone/sources.git'), [`${raw}/repo/index.json`, `${raw}/HEAD/index.json`]);
  assert.deepEqual(indexAddresses('https://github.com/someone/sources/tree/main/dist'), [`${raw}/main/dist/index.json`]);
  assert.deepEqual(indexAddresses('https://github.com/someone/sources/blob/repo/index.json'), [`${raw}/repo/index.json`]);
  assert.deepEqual(indexAddresses('https://sources.example.org/all'), [INDEX]);
  assert.deepEqual(indexAddresses('https://sources.example.org/all/?a=1#b'), [INDEX]);
  assert.deepEqual(indexAddresses('https://sources.example.org/my.json'), ['https://sources.example.org/my.json']);
  for (const not of ['', 'http://sources.example.org', 'file:///c:/sources', 'https://me:secret@example.org/', 'sources', 'https://localhost/x']) assert.deepEqual(indexAddresses(not), [], not);
});

test('a repository added lists its sources; one installed runs as any package does; removed, it is gone, its sign-in first', async () => {
  const m = made([{ manifest: manifest() }, { manifest: manifest({ id: 'other', name: 'Other', adult: true }) }]);
  assert.deepEqual(stateOf(await m.ask('state')), { repositories: [], others: [] });
  assert.equal(await m.repositories.folder(), undefined);
  const [added] = stateOf(await m.ask('add', HOME)).repositories;
  assert.deepEqual({ ...added, sources: added!.sources.map((s) => [s.id, s.name, s.adult, s.version, s.installed, s.site]) },
    { url: INDEX, name: 'sources.example.org/all', sources: [['example', 'Example', false, 1, null, 'example.org'], ['other', 'Other', true, 1, null, 'example.org']] });
  assert.deepEqual(m.asked, [INDEX], 'nothing but the index asked');
  assert.equal(codeOf(await m.ask('add', INDEX)), 'already');

  const now = stateOf(await m.ask('install', INDEX, 'example'));
  assert.deepEqual(now.repositories[0]!.sources.map((s) => s.installed), [1, null]);
  const [one, ...rest] = await m.installed();
  assert.equal(rest.length, 0);
  assert.deepEqual([one!.id, one!.version, one!.script, one!.unavailable], ['example', 1, SCRIPT, []]);
  assert.deepEqual(m.changed, [['example']]);
  assert.equal(existsSync(join(m.dir, 'incoming')), false);

  assert.deepEqual(stateOf(await m.ask('uninstall', 'example')).repositories[0]!.sources.map((s) => s.installed), [null, null]);
  assert.deepEqual([m.removing, m.changed.length, existsSync(join(m.dir, 'packages', 'example'))], [['example'], 2, false]);
  assert.deepEqual(await m.installed(), []);
});

test('an address with no repository, one that can\'t be reached, and one that isn\'t an index', async () => {
  const m = made([]);
  assert.equal(codeOf(await m.ask('add', 'http://sources.example.org')), 'address');
  assert.equal(codeOf(await m.ask('add', 'https://sources.example.org/none')), 'no-index');
  writeFileSync(join(m.web, 'page.json'), '<html>');
  assert.equal(codeOf(await m.ask('add', `${HOME}page.json`)), 'no-index');
  m.o.down = true;
  assert.equal(codeOf(await m.ask('add', HOME)), 'unreachable');
  assert.deepEqual(stateOf(await m.ask('state')).repositories, []);
  await assert.rejects(m.ask('constructor'), /no such call/);
});

test('a file that isn\'t the one the index names, and a package that can\'t run here, aren\'t installed', async () => {
  const m = made([{ manifest: manifest() }, { manifest: manifest({ id: 'checked' }), entry: { needs: ['check'] } }, { manifest: manifest({ id: 'later' }), entry: { spec: '9.0' } },
    { manifest: manifest({ id: 'sly' }), entry: { hosts: ['example.org'] } }]);
  const [added] = stateOf(await m.ask('add', HOME)).repositories;
  assert.deepEqual(added!.sources.map((s) => [s.id, !!s.unavailable]), [['example', false], ['checked', true], ['later', true], ['sly', false]]);
  writeFileSync(join(m.web, 'packages/example/1/source.js'), `${SCRIPT}// more`);
  // ('sly': its manifest reaches more than its entry in the index says.)
  for (const id of ['example', 'checked', 'later', 'sly', 'none']) assert.equal(codeOf(await m.ask('install', INDEX, id)), 'failed', id);
  assert.deepEqual([await m.installed(), m.changed], [[], []]);
});

test('an update: listed once the repository is asked again, installed over the one there; one that reaches another site asks first', async () => {
  const m = made([{ manifest: manifest() }]);
  await m.ask('add', HOME);
  await m.ask('install', INDEX, 'example');
  const wider = manifest({ hosts: [...manifest().hosts, 'new.example.net'] });
  m.publish([{ manifest: wider, version: 2, script: `${SCRIPT}// 2` }]);
  const [listed] = stateOf(await m.ask('refresh')).repositories[0]!.sources;
  assert.deepEqual([listed!.version, listed!.installed], [2, 1]);
  assert.deepEqual(await m.ask('install', INDEX, 'example'), { ok: false, code: 'hosts', hosts: ['new.example.net'] });
  assert.equal((await m.installed())[0]!.version, 1);
  // Its file isn't there: the one installed stays.
  rmSync(join(m.web, 'packages/example/2/source.js'));
  assert.equal(codeOf(await m.ask('install', INDEX, 'example', ['new.example.net'])), 'unreachable');
  assert.equal((await m.installed())[0]!.script, SCRIPT);
  m.publish([{ manifest: wider, version: 2, script: `${SCRIPT}// 2` }]);
  assert.equal(stateOf(await m.ask('install', INDEX, 'example', ['new.example.net'])).repositories[0]!.sources[0]!.installed, 2);
  assert.deepEqual((await m.installed()).map((p) => [p.version, p.script]), [[2, `${SCRIPT}// 2`]]);
  assert.equal(existsSync(join(m.dir, 'packages/example/1')), false, 'the version before is gone');
});

test('a repository that can\'t be read keeps what it listed; removed, what was installed from it stays, and is known again once it is back', async () => {
  const m = made([{ manifest: manifest() }, { manifest: manifest({ id: 'other', name: 'Other' }) }]);
  await m.ask('add', HOME);
  await m.ask('install', INDEX, 'example');
  m.o.down = true;
  const [kept] = stateOf(await m.ask('refresh')).repositories;
  assert.deepEqual([kept!.failed, kept!.sources.length], [true, 2]);
  const after = stateOf(await m.ask('remove', INDEX));
  assert.deepEqual([after.repositories, after.others.map((s) => [s.id, s.installed])], [[], [['example', 1]]]);
  assert.equal((await m.installed()).length, 1);
  m.o.down = false;
  // One that lists it no more still shows it, to be removed.
  m.publish([{ manifest: manifest({ id: 'other', name: 'Other' }) }]);
  const back = stateOf(await m.ask('add', HOME));
  assert.deepEqual([back.others, back.repositories[0]!.sources.map((s) => [s.id, s.installed])], [[], [['other', null], ['example', 1]]]);
});
