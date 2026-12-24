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
import { indexAddresses } from '../source-library/addresses.ts';
import { sourceRepositories, type Answer, type State } from '../source-library/repositories.ts';
import { SCRIPT, manifest, writeIndex, type Made } from './fixtures/source-package.ts';

const scratch = mkdtempSync(join(tmpdir(), 'shiori-source-repositories-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;

const HOME = 'https://sources.example.org/all/', ELSE = 'https://sources.example.org/else/';
const INDEX = `${HOME}index.json`;
// A web with one repository at HOME, of the packages `publish` last wrote, and the app's store of repositories.
function made(packages: Made[]) {
  const web = join(scratch, `web-${++n}`), dir = join(scratch, `app-${n}`);
  const asked: string[] = [], changed: string[][] = [], removing: string[] = [], tuned: string[] = [];
  const keys = new Map<string, string>();
  const o = { down: false, icon: null as string | Buffer | null, language: 'en' };
  const publish = (next: Made[]) => writeIndex(web, next);
  publish(packages);
  const repositories = sourceRepositories({
    dir, changed: (ids) => changed.push(ids), removing: async (id) => { removing.push(id); },
    secrets: { has: async (id, s) => keys.has(`${id} ${s}`), set: async (id, s, key) => { if (key === null) keys.delete(`${id} ${s}`); else keys.set(`${id} ${s}`, key); } },
    language: () => o.language, tuned: (id) => { tuned.push(id); },
    async fetch(url, init) {
      asked.push(url);
      assert.equal(init.credentials, 'omit');
      if (o.down) throw new Error('no network');
      if (o.icon !== null && url.endsWith('.png')) { assert.equal(init.redirect, 'error'); return new Response(new Uint8Array(Buffer.from(o.icon))); }
      const file = url.startsWith(HOME) ? join(web, url.slice(HOME.length)) : url.startsWith(ELSE) ? join(`${web}-else`, url.slice(ELSE.length)) : '';
      return file && existsSync(file) ? new Response(readFileSync(file)) : new Response('', { status: 404 });
    },
  });
  const installed = async () => repositories.installed();
  return { web, dir, asked, changed, removing, tuned, keys, o, publish, repositories, ask: repositories.ask, installed };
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
  assert.deepEqual(stateOf(await m.ask('state')), { repositories: [], sources: [] });
  assert.equal((await m.repositories.installed()).length || undefined, undefined);
  const added = stateOf(await m.ask('add', HOME));
  assert.deepEqual(added.repositories, [{ url: INDEX, name: 'sources.example.org/all' }]);
  assert.deepEqual(added.sources.map((s) => [s.id, s.name, s.adult, s.version, s.installed, s.site, s.from, s.by]),
    [['example', 'Example', false, '1', null, 'example.org', INDEX, 'sources.example.org/all'], ['other', 'Other', true, '1', null, 'example.org', INDEX, 'sources.example.org/all']]);
  assert.deepEqual(m.asked, [INDEX], 'nothing but the index asked');
  assert.equal(codeOf(await m.ask('add', INDEX)), 'already');

  const now = stateOf(await m.ask('install', INDEX, 'example'));
  assert.deepEqual(now.sources.map((s) => s.installed), ['1', null]);
  const [one, ...rest] = await m.installed();
  assert.equal(rest.length, 0);
  assert.deepEqual([one!.id, one!.version, one!.script, one!.unavailable], ['example', '1', SCRIPT, []]);
  assert.deepEqual(m.changed, [['example']]);
  assert.equal(existsSync(join(m.dir, 'incoming')), false);

  assert.deepEqual(stateOf(await m.ask('uninstall', 'example')).sources.map((s) => s.installed), [null, null]);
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
  const added = stateOf(await m.ask('add', HOME));
  assert.deepEqual(added.sources.map((s) => [s.id, s.unavailable]), [['example', undefined], ['checked', 'here'], ['later', 'update'], ['sly', undefined]], 'a newer app is said to be needed only where one would run it');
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
  m.publish([{ manifest: wider, version: '1.1', script: `${SCRIPT}// 2` }]);
  const [listed] = stateOf(await m.ask('refresh')).sources;
  assert.deepEqual([listed!.version, listed!.installed, listed!.update], ['1.1', '1', true]);
  assert.deepEqual(await m.ask('install', INDEX, 'example'), { ok: false, code: 'hosts', hosts: ['new.example.net'] });
  assert.equal((await m.installed())[0]!.version, '1');
  // Its file isn't there: the one installed stays.
  rmSync(join(m.web, 'packages/example/1.1/source.js'));
  assert.equal(codeOf(await m.ask('install', INDEX, 'example', ['new.example.net'])), 'unreachable');
  assert.equal((await m.installed())[0]!.script, SCRIPT);
  m.publish([{ manifest: wider, version: '1.1', script: `${SCRIPT}// 2` }]);
  const [updated] = stateOf(await m.ask('install', INDEX, 'example', ['new.example.net'])).sources;
  assert.deepEqual([updated!.installed, updated!.update], ['1.1', undefined]);
  assert.deepEqual((await m.installed()).map((p) => [p.version, p.script]), [['1.1', `${SCRIPT}// 2`]]);
  assert.equal(existsSync(join(m.dir, 'packages/example/1')), false, 'the version before is gone');
});

test('a repository that can\'t be read keeps what it listed; removed, what was installed from it stays, and is known again once it is back', async () => {
  const m = made([{ manifest: manifest() }, { manifest: manifest({ id: 'other', name: 'Other' }) }]);
  await m.ask('add', HOME);
  await m.ask('install', INDEX, 'example');
  m.o.down = true;
  const kept = stateOf(await m.ask('refresh'));
  assert.deepEqual([kept.repositories[0]!.failed, kept.sources.length], [true, 2]);
  const after = stateOf(await m.ask('remove', INDEX));
  assert.deepEqual([after.repositories, after.sources.map((s) => [s.id, s.installed, s.by])], [[], [['example', '1', 'sources.example.org/all']]]);
  assert.equal((await m.installed()).length, 1);
  m.o.down = false;
  // One that lists it no more still shows it, to be removed.
  m.publish([{ manifest: manifest({ id: 'other', name: 'Other' }) }]);
  const back = stateOf(await m.ask('add', HOME));
  assert.deepEqual(back.sources.map((s) => [s.id, s.installed]), [['example', '1'], ['other', null]]);
});

test('a source two repositories have is listed once: the later version\'s, or, once installed, the repository\'s it came from', async () => {
  const m = made([{ manifest: manifest() }]);
  writeIndex(`${m.web}-else`, [{ manifest: manifest(), version: '1.2' }]);
  await m.ask('add', HOME);
  assert.deepEqual(stateOf(await m.ask('add', ELSE)).sources.map((s) => [s.version, s.by]), [['1.2', 'sources.example.org/else']]);
  const [here] = stateOf(await m.ask('install', INDEX, 'example')).sources;
  assert.deepEqual([here!.installed, here!.version, here!.from, here!.update], ['1', '1', INDEX, undefined]);
});

test('what an earlier Shiori Desktop kept, versions as whole numbers, is read as any other', async () => {
  const m = made([{ manifest: manifest() }, { manifest: manifest({ id: 'other', name: 'Other' }) }]);
  await m.ask('add', HOME);
  await m.ask('install', INDEX, 'example');
  for (const file of ['repositories.json', 'index.json']) {
    const at = join(m.dir, file), kept = readFileSync(at, 'utf8');
    writeFileSync(at, kept.replaceAll('"version": "1"', '"version": 1'));
    assert.notEqual(readFileSync(at, 'utf8'), kept, file);
  }
  const state = stateOf(await m.ask('state'));
  assert.deepEqual(state.repositories.map((r) => r.url), [INDEX]);
  assert.deepEqual(state.sources.map((s) => [s.id, s.installed, s.version, s.update]), [['example', '1', '1', undefined], ['other', null, '1', undefined]]);
  m.publish([{ manifest: manifest(), version: '1.1' }, { manifest: manifest({ id: 'other', name: 'Other' }) }]);
  assert.equal(stateOf(await m.ask('refresh')).sources[0]!.update, true);
  assert.equal(stateOf(await m.ask('install', INDEX, 'example')).sources[0]!.installed, '1.1');
});

test('an icon: the one a source\'s entry names, on a host of its own, as a picture; else none', async () => {
  const PNG = Buffer.from('89504e470d0a1a0a00', 'hex'), mark = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;
  const m = made([{ manifest: manifest(), entry: { icon: 'https://example.org/icon.png' } }, { manifest: manifest({ id: 'marked' }), entry: { icon: mark } },
    { manifest: manifest({ id: 'sly' }), entry: { icon: 'https://elsewhere.example.net/icon.png' } }, { manifest: manifest({ id: 'none' }) }]);
  await m.ask('add', HOME);
  m.o.icon = PNG;
  const asked = m.asked.length;
  assert.deepEqual(await Promise.all(['example', 'marked', 'sly', 'none', 'unknown'].map((id) => m.repositories.icon(id))),
    [`data:image/png;base64,${PNG.toString('base64')}`, mark, null, null, null]);
  assert.deepEqual(m.asked.slice(asked), ['https://example.org/icon.png']);
  m.o.icon = '<!doctype html><svg></svg>';
  assert.equal(await m.repositories.icon('example'), null, 'a page is no icon');
});

test('S7.5 what the person chooses of a source\'s settings is kept, and its keys apart; its languages stand at the app\'s till they are chosen; uninstalled, none stays', async () => {
  const settings = [
    { id: 'languages', name: 'Languages', kind: 'many' as const, options: [{ id: 'en', name: 'English' }, { id: 'zh-hk', name: 'Chinese' }, { id: 'fr', name: 'French' }], default: ['en'] },
    { id: 'big', name: 'Large pages', kind: 'toggle' as const }, { id: 'key', name: 'API key', kind: 'secret' as const },
  ];
  const m = made([{ manifest: manifest({ settings }) }, { manifest: manifest({ id: 'other', name: 'Other' }) }]);
  await m.ask('add', HOME);
  await m.ask('install', INDEX, 'other');
  const here = stateOf(await m.ask('install', INDEX, 'example'));
  assert.deepEqual(here.sources.map((s) => [s.id, s.settings]), [['example', true], ['other', undefined]]);
  const values = async () => { const a = await m.ask('settings', 'example'); assert.ok(a.ok); return Object.fromEntries(a.settings!.map((s) => [s.setting.id, s.value])); };
  const reads = async (setting: string) => m.repositories.setting('example', setting);

  assert.deepEqual([await values(), await reads('languages'), await reads('big')], [{ languages: ['en'], big: null, key: false }, ['en'], undefined]);
  m.o.language = 'zh-TW';
  assert.deepEqual(await reads('languages'), ['zh-hk'], 'the app\'s language, where the source has it');
  m.o.language = 'ko';
  assert.deepEqual([(await values()).languages, await reads('languages')], [['en'], ['en']], 'else the source\'s default');

  assert.equal(codeOf(await m.ask('set', 'example', { languages: ['en', 'fr'], big: true, key: ' made-up-key ' })), 'ok');
  assert.deepEqual([await values(), await reads('languages'), m.keys.get('example key'), m.tuned], [{ languages: ['en', 'fr'], big: true, key: true }, ['en', 'fr'], 'made-up-key', ['example']]);
  assert.equal(await reads('key'), undefined, 'a key is no setting a source reads');
  assert.doesNotMatch(readFileSync(join(m.dir, 'settings', 'example.json'), 'utf8'), /made-up/);
  for (const bad of [{ languages: ['de'] }, { big: 'yes' }, { key: 'two\nlines' }, { key: '' }, { nope: 1 }, null]) assert.equal(codeOf(await m.ask('set', 'example', bad)), 'failed', JSON.stringify(bad));
  assert.equal(codeOf(await m.ask('set', 'other', { big: true })), 'failed');
  assert.deepEqual([(await values()).languages, m.tuned.length], [['en', 'fr'], 1], 'nothing kept of what is refused');

  await m.ask('set', 'example', { languages: [], key: null });
  assert.deepEqual([await reads('languages'), m.keys.size], [[], 0], 'none chosen is a choice');
  await m.ask('set', 'example', { languages: null });
  assert.deepEqual(await reads('languages'), ['en'], 'back to its default');

  // An update that has no place for a choice leaves it unheard.
  await m.ask('set', 'example', { languages: ['fr'], key: 'made-up-key' });
  m.publish([{ manifest: manifest({ settings: [{ ...settings[0]!, options: ['en'] }, settings[2]!] }), version: '1.1' }]);
  await m.ask('refresh');
  await m.ask('install', INDEX, 'example');
  assert.deepEqual(await values(), { languages: ['en'], key: true });
  await m.ask('uninstall', 'example');
  assert.deepEqual([m.keys.size, existsSync(join(m.dir, 'settings', 'example.json'))], [0, false]);
});
