// source-packages.test.ts — the installed sources as the main process reads them (source-library/packages.ts),
// from folders a test lays out as the release job writes them: each file checked against the index's SHA-256
// before it's used, a package of another spec not run, one whose needs this host can't give listed as unavailable
// with the reason and no script to run, a package's page script read and checked as its source is, and one working
// folder listed as unreleased.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pastedSignIn, readInstalled, windowSignIn } from '../source-library/packages.ts';
import { HANGS, PAGE, SCRIPT, manifest, writeIndex, writeWorking } from './fixtures/source-package.ts';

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
  assert.equal(one!.version, '1');
  assert.equal(one!.name, 'Example');
  assert.equal(one!.script, SCRIPT);
  assert.equal(one!.manifest!.home, 'https://example.org');
  assert.deepEqual(one!.unavailable, []);
  assert.deepEqual(one!.without, [], 'its sign-in, in Shiori Desktop\'s window, is given');
  assert.equal(one!.unreleased, undefined);
  assert.deepEqual([other!.id, other!.version, other!.script, other!.without], ['other', '3', HANGS, []]);
});

test('a sign-in in Shiori Desktop\'s window, or by pasting the site\'s cookies into one, is given where signing out clears only the source\'s own cookies; any other runs signed out, saying so', async () => {
  const dir = folder();
  const window = (cookies: string[]) => ({ kind: 'window' as const, unlocks: ['adult' as const], page: 'https://www.example.org/login', cookies });
  const pasted = (cookies: string[]) => ({ kind: 'cookies' as const, unlocks: ['adult' as const], cookies, asks: ['member', 'pass'] });
  writeIndex(dir, [
    { manifest: manifest({ id: 'window', auth: window(['example.org']) }) },
    { manifest: manifest({ id: 'sub', auth: window(['www.example.org', 'cdn.example.net']) }) },
    { manifest: manifest({ id: 'wide', auth: window(['example.org', 'org']) }) },
    { manifest: manifest({ id: 'other', auth: window(['example.com']) }) },
    { manifest: manifest({ id: 'cookies', auth: pasted(['example.org', 'www.example.org']) }) },
    { manifest: manifest({ id: 'cookies-other', auth: pasted(['example.org', 'example.com']) }) },
    { manifest: manifest({ id: 'key', settings: [{ id: 'key', name: 'Key', kind: 'secret' }],
      auth: { kind: 'key', unlocks: ['archive'], key: { setting: 'key', header: 'x-key', on: ['api.example.org'] } } }) },
  ]);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.without.map((r) => r.why)]), [
    ['window', [], []], ['sub', [], []], ['wide', [], ['sign-in']], ['other', [], ['sign-in']], ['cookies', [], []], ['cookies-other', [], ['sign-in']], ['key', [], ['sign-in']]]);
  const says = Object.fromEntries(listed.map((p) => [p.id, p.without[0]?.says]));
  assert.match(says.wide!, /cookies of a site it doesn't ask.*runs signed out/);
  assert.match(says['cookies-other']!, /cookies of a site it doesn't ask.*runs signed out/);
  assert.match(says.key!, /a key its site gave isn't in Shiori Desktop: it runs signed out/);
  assert.deepEqual(windowSignIn(listed[1]!.manifest!), { page: 'https://www.example.org/login', cookies: ['www.example.org', 'cdn.example.net'] });
  assert.equal(windowSignIn(listed[4]!.manifest!), null);
  assert.deepEqual(pastedSignIn(listed[4]!.manifest!), { asks: ['member', 'pass'], cookies: ['example.org', 'www.example.org'] });
  for (const at of [0, 5, 6]) assert.equal(pastedSignIn(listed[at]!.manifest!), null, listed[at]!.id);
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
  assert.match(listed[0]!.unavailable[0]!.says, /written for spec 1\.9, and this Shiori Desktop reads 1\.\d+: it needs an update/);
});

test('one whose needs this host can\'t give is listed as unavailable, with the reason, and has no script to run', async () => {
  const dir = folder();
  const page = { name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] };
  writeIndex(dir, [
    { manifest: manifest({ id: 'checked', pages: [{ ...page, earns: 'session', check: true }] }), page: PAGE },
    { manifest: manifest({ id: 'newer' }), entry: { needs: ['camera' as 'page'] } },
  ]);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script, p.page]), [['checked', ['check'], undefined, undefined], ['newer', ['needs'], undefined, undefined]]);
  assert.match(listed[0]!.unavailable[0]!.says, /check in the site's own page is passed, and Shiori Desktop's windows don't pass such checks/);
  assert.match(listed[1]!.unavailable[0]!.says, /"camera"/);
  assert.ok(listed[0]!.manifest, 'its manifest is still read, to show it');
  // A page that works only once the site's check is passed in it needs the same; the development start alone may say it
  // gives it, for a working folder, to run the cases that don't need it.
  const behind = manifest({ id: 'behind', pages: [{ ...page, check: true }] });
  writeIndex(dir, [{ manifest: behind, page: PAGE }]);
  assert.deepEqual((await readInstalled({ index: dir, gives: ['check'] })).map((p) => [p.id, why(p), p.script]), [['behind', ['check'], undefined]], 'never an installed one');
  const working = folder();
  writeWorking(working, behind, SCRIPT, PAGE);
  assert.deepEqual((await readInstalled({ working })).map((p) => [why(p), p.script]), [[['check'], undefined]]);
  assert.deepEqual((await readInstalled({ working, gives: ['check'] })).map((p) => [why(p), p.script === SCRIPT, p.page]), [[[], true, PAGE]]);
});

test('a package whose site pages run a function runs with its page.js, checked against the index as source.js is', async () => {
  const dir = folder();
  const reader = { name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] };
  const token = { name: 'gate', url: 'https://www.example.org/', run: 'gate', routes: ['token'],
    earns: { from: 'token', header: 'x-token', on: ['api.example.org'], refused: [403] } };
  writeIndex(dir, [
    { manifest: manifest({ id: 'pages', pages: [reader, token] }), page: PAGE },
    { manifest: manifest({ id: 'changed', pages: [reader] }), page: PAGE },
    { manifest: manifest({ id: 'none', pages: [reader] }) },
    { manifest: manifest({ id: 'earns', pages: [{ name: 'plain', url: 'https://www.example.org/', earns: 'session', check: true }, reader] }), page: PAGE },
  ]);
  writeFileSync(join(dir, 'packages/changed/1/page.js'), `${PAGE}// and one line more\n`);
  const listed = await readInstalled({ index: dir });
  assert.deepEqual(listed.map((p) => [p.id, why(p), p.script === SCRIPT, p.page]), [
    ['pages', [], true, PAGE], ['changed', ['files'], false, undefined], ['none', ['files'], false, undefined], ['earns', ['check'], false, undefined]]);
  assert.match(listed[1]!.unavailable[0]!.says, /page\.js isn't the file the index names/);
  assert.match(listed[2]!.unavailable[0]!.says, /page\.js is missing/);
  // A package with no page that runs a function has no page script to run.
  writeIndex(dir, [{ manifest: manifest() }]);
  assert.equal((await readInstalled({ index: dir }))[0]!.page, undefined);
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
    [['other', 'Example', '1', false, false], ['example', 'Example, as it is being written', null, true, true]]);
  assert.deepEqual((await readInstalled({ working: folder() })).map((p) => [p.unreleased, why(p)]), [[true, ['files']]], 'an empty working folder runs nothing');
  // Its page script beside them, where its pages run one.
  const pages = manifest({ pages: [{ name: 'reader', url: 'https://www.example.org/read', run: 'read', routes: ['pages'] }] });
  const withPage = folder(), withoutPage = folder();
  writeWorking(withPage, pages, SCRIPT, PAGE);
  writeWorking(withoutPage, pages);
  assert.deepEqual([...await readInstalled({ working: withPage }), ...await readInstalled({ working: withoutPage })].map((p) => [why(p), p.page]),
    [[[], PAGE], [['files'], undefined]]);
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
