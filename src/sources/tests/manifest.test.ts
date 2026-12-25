import test from 'node:test';
import assert from 'node:assert/strict';
import { manifestFaults, needsOf, paceOf, publishedFaults, ratesOf, withFamily } from '../manifest.ts';
import type { Manifest } from '../types.ts';
import { manifest } from './kit.ts';

const faultsOf = (more: Record<string, unknown>) => manifestFaults({ ...manifest(), ...more });
const points = (more: Record<string, unknown>) => [...new Set(faultsOf(more).map((f) => f.point))];

test('S1.1 a manifest that fits has no faults', () => {
  assert.deepEqual(manifestFaults(manifest()), []);
  const full: Manifest = manifest({
    names: { ja: '例' }, icon: 'https://example.org/icon.png',
    hosts: ['example.org', { host: 'api.example.org', as: 'client', session: true, referer: 'https://example.org/', origin: 'https://example.org', retry: { on: [503], wait: 2500, times: 1 }, sees: ['x-pages'] }],
    signs: [{ is: 'throttled', status: 429, wait: { header: 'x-reset' } }, { is: 'sign-in', redirect: '{home}/login' }, { is: 'banned', status: [403], text: 'banned' }],
    buckets: [{ match: 'api.example.org/at-home/', perMinute: 40, hold: { remaining: 'x-ratelimit-remaining', resume: 'x-ratelimit-retry-after' }, basis: { from: 'published', url: 'https://example.org/limits' } }],
    shares: 'example-servers', rates: { ahead: 3, pages: 4, jobs: 2 },
    pages: [{ name: 'front', url: 'https://example.org/', run: 'serve', at: 'ready', routes: ['ask', 'token'], earns: { from: 'token', param: 'crt', on: ['api.example.org'], refused: [400, 401] } }],
    search: { tags: ['tag', 'genre'], people: ['art', 'story'], languages: ['en', 'ja'], sorts: ['latest', { id: 'best', name: 'Best' }] },
    filters: [{ id: 'status', name: 'Status', kind: 'one', options: ['any', { id: 'done', name: 'Completed' }], default: 'any' }, { id: 'full', name: 'Full colour', kind: 'toggle', on: ['latest'] }],
    details: 'inline',
    refs: { item: { link: '{home}/t/{ref}', reads: ['{home}/t/{ref}'], short: '{ref:8}' }, chapter: { shape: '{title}~{chapter}', of: '{title}', reads: ['{home}/t/{title}/{chapter}'] } },
    defaults: { category: 'audio drama', rating: 'mature', language: 'en', direction: 'rtl', title: 'en' },
    words: { category: [{ id: 'audio drama', name: 'Audio drama', names: { ja: 'ドラマCD' } }], rating: [{ id: 'mature', name: 'Mature' }] },
    gives: ['cover', 'tags', 'chapters', 'chapter.number', 'counts.chapters'],
    auth: {
      kind: 'key', unlocks: ['archive', 'limits'], key: { setting: 'key', header: 'authorization', format: 'Key {key}', on: ['api.example.org'] },
      pace: { interval: 250, basis: { from: 'reference', url: 'https://example.org/limits' } },
      buckets: [{ match: 'api.example.org/at-home/', perMinute: 80, basis: { from: 'published', url: 'https://example.org/limits' } }],
    },
    settings: [{ id: 'key', name: 'API key', kind: 'secret' }, { id: 'quality', name: 'Quality', kind: 'one', options: ['original', 'saver'] }, { id: 'pages', name: 'Pages', kind: 'number', default: 5, min: 1, max: 10 }],
    continuity: { pageKey: 'ex://{title}/{chapter}/{n}.{ext}', moves: true },
    na: { 'S3.10': { reason: 'The site serves no page thumbnails', evidence: 'https://example.org/t/1' } },
  });
  assert.deepEqual(manifestFaults(full), []);
});

test('S1.1 a missing field, a wrong shape and a field the schema doesn\'t know are each a fault', () => {
  const { name: _name, ...nameless } = manifest();
  assert.deepEqual(manifestFaults(nameless).map((f) => f.at), ['name']);
  assert.deepEqual(faultsOf({ adult: 'no' }).map((f) => f.at), ['adult']);
  assert.deepEqual(faultsOf({ colour: 'red' }).map((f) => f.at), ['colour']);
  assert.deepEqual(faultsOf({ spec: '2.0' }).map((f) => f.at), ['spec']);
  assert.deepEqual(faultsOf({ spec: '1.7' }).map((f) => f.at), ['spec'], 'a later minor than this library reads');
  assert.deepEqual(faultsOf({ gives: ['cover', 'colour'] }).map((f) => f.at), ['gives[1]']);
  assert.deepEqual(faultsOf({ lists: ['popular', 'popular'] }).map((f) => f.at), ['lists']);
});

test('S3.6 details a card at a time are words of spec 1.1', () => {
  assert.deepEqual(faultsOf({ spec: '1.0', details: 'each' }).map((f) => f.at), ['spec']);
  assert.deepEqual(faultsOf({ spec: '1.1', details: 'each', gives: ['cover', 'chapters', 'chapter.thumbs'] }), []);
});

test('S1.1 a search finds a person by a role of the model\'s, and a work by a language\'s code', () => {
  assert.deepEqual(faultsOf({ search: { people: ['artist'], languages: ['english'] } }).map((f) => f.at), ['search.people[0]', 'search.languages[0]']);
  assert.deepEqual(faultsOf({ search: { people: [], languages: [] } }).map((f) => f.at), ['search.people', 'search.languages']);
});

test('an id of the source\'s own is one word: lower case letters, digits, - and _, starting with a letter', () => {
  const status = (options: unknown[]) => faultsOf({ filters: [{ id: 'status', name: 'Status', kind: 'many', options }], search: {} }).map((f) => f.at);
  assert.deepEqual(status(['on_hiatus', 'not-yet', { id: 'done2', name: 'Done' }]), [], 'a site\'s own value with an underscore is one word');
  assert.deepEqual(status(['On_hiatus']), ['filters[0].options[0]']);
  assert.deepEqual(status(['on hiatus']), ['filters[0].options[0]']);
  assert.deepEqual(status(['_hiatus']), ['filters[0].options[0]']);
});

test('each kind of fault names its point', () => {
  assert.deepEqual(points({ id: 'Example' }), ['S1.6']);
  assert.deepEqual(points({ defaults: { category: 'webtoon' } }), ['S1.7']);
  assert.deepEqual(points({ na: { 'S3.10': { reason: 'none' } } }), ['S1.9']);
  assert.deepEqual(points({ words: { category: [{ id: 'manga', name: 'Manga' }] } }), ['S1.16'], 'a word the app ships isn\'t declared again');
  assert.deepEqual(points({ words: { rating: [{ id: 'Mature', name: 'Mature' }] } }), ['S1.16']);
  assert.deepEqual(points({ words: { rating: [{ id: 'mature' }] } }), ['S1.16'], 'a declared word has a name to show');
  assert.deepEqual(points({ defaults: { rating: 'mature' } }), ['S1.7'], 'a default outside the app\'s own words is declared first');
  assert.deepEqual(points({ hosts: ['example.org', '*.org'] }), ['S1.11']);
  assert.deepEqual(points({ home: 'https://elsewhere.example' }), ['S1.11']);
  assert.deepEqual(points({ icon: 'https://elsewhere.example/i.png' }), ['S1.11']);
  assert.deepEqual(points({ signs: [{ is: 'slow' }] }), ['S4.7']);
  assert.deepEqual(points({ auth: { kind: 'window', unlocks: [], page: 'https://example.org/login', cookies: ['example.org'] } }), ['S7.1']);
  assert.deepEqual(points({ settings: [{ id: 'n', name: 'N', kind: 'number' }] }), ['S7.5']);
  assert.deepEqual(points({ settings: [{ id: 'q', name: 'Q', kind: 'one', options: ['a', 'b'], default: 'c' }] }), ['S7.5']);
  assert.deepEqual(points({ pace: { interval: 500 } }), ['S8.1']);
  assert.deepEqual(points({ pace: { interval: 500, basis: { from: 'default' } } }), ['S8.1']);
  assert.deepEqual(points({ pace: { basis: { from: 'measured', date: '2026-12-10' } } }), ['S8.1']);
  assert.deepEqual(points({ buckets: [{ match: 'api.example.org/x/', interval: 100, perMinute: 5, basis: { from: 'measured', date: '2026-12-10' } }] }), ['S8.3']);
});

test('S8.3 a bucket may name a method and the pattern its path fits', () => {
  const bucket = (more: Record<string, unknown>) => faultsOf({ buckets: [{ match: 'api.example.org/galleries/', perMinute: 2, basis: { from: 'measured', date: '2026-12-10' }, ...more }] }).map((f) => [f.at, f.point]);
  assert.deepEqual(bucket({ method: 'POST', path: '/galleries/{id}/download' }), []);
  assert.deepEqual(bucket({ method: 'PUT' }), [['buckets[0].method', 'S8.3']]);
  assert.deepEqual(bucket({ path: 'galleries/{id}' }), [['buckets[0].path', 'S8.3']], 'from its first /');
  assert.deepEqual(bucket({ path: '/galleries/{id' }), [['buckets[0].path', 'S8.3']]);
  assert.deepEqual(bucket({ path: '{home}/galleries/{id}' }), [['buckets[0].path', 'S8.3']]);
});

test('S7.1 S8.1 S8.3 a sign-in that unlocks limits says the pace and the buckets kept to while signed in, and only it', () => {
  const key = { setting: 'key', header: 'authorization', on: ['example.org'] };
  const settings = [{ id: 'key', name: 'Key', kind: 'secret' }];
  const reference = { from: 'reference', url: 'https://example.org/limits' };
  const auth = (more: Record<string, unknown>) => faultsOf({ settings, auth: { kind: 'key', key, ...more } }).map((f) => [f.at, f.point]);
  assert.deepEqual(auth({ unlocks: ['limits'], pace: { interval: 250, basis: reference } }), []);
  assert.deepEqual(auth({ unlocks: ['limits'], buckets: [{ match: 'example.org/search', perMinute: 20, basis: reference }] }), []);
  assert.deepEqual(auth({ unlocks: ['limits'] }), [['auth.unlocks', 'S7.1']], 'higher limits are a pace or buckets');
  assert.deepEqual(auth({ unlocks: ['archive'], pace: { interval: 250, basis: reference } }), [['auth', 'S7.1']], 'only where it unlocks limits');
  assert.deepEqual(auth({ unlocks: ['limits'], pace: { interval: 250 } }), [['auth.pace.basis', 'S8.1']]);
  assert.deepEqual(auth({ unlocks: ['limits'], pace: { basis: reference } }), [['auth.pace', 'S8.1']]);
  assert.deepEqual(auth({ unlocks: ['limits'], buckets: [{ match: 'example.org/search', basis: reference }] }), [['auth.buckets[0]', 'S8.3']]);
});

test('what belongs together is checked together', () => {
  assert.ok(faultsOf({ auth: { kind: 'key', unlocks: ['limits'], key: { setting: 'key', header: 'x-key', on: ['example.org'] } } }).some((f) => f.at === 'auth.key.setting'));
  assert.ok(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'] } }).some((f) => f.at === 'auth.asks'));
  assert.deepEqual(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'], asks: ['member_id', 'pass'] } }), []);
  assert.deepEqual(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'], asks: ['pass'], page: 'https://example.org/login' } }), [], 'it may name the page to sign in on');
  assert.deepEqual(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'], asks: ['pass'], page: 'https://elsewhere.test/login' } }).map((f) => f.at), ['auth.page'], 'on a host of its own');
  assert.deepEqual(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'], asks: ['a name', 'b=c', ''] } }).map((f) => f.at), ['auth.asks[0]', 'auth.asks[1]', 'auth.asks[2]'], 'each a cookie\'s name');
  const window = { kind: 'window', unlocks: ['all'], page: 'https://example.org/login', cookies: ['example.org'] };
  assert.deepEqual(faultsOf({ auth: { ...window, holds: ['session'] } }), [], 'a window may name the cookies that carry its sign-in');
  assert.deepEqual(faultsOf({ auth: { ...window, holds: ['a name'] } }).map((f) => f.at), ['auth.holds[0]'], 'each a cookie\'s name');
  assert.deepEqual(faultsOf({ auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org'], asks: ['pass'], holds: ['pass'] } }).map((f) => [f.at, f.point]), [['auth.holds', 'S7.1']], 'a window\'s alone');
  assert.ok(faultsOf({ pages: [{ name: 'p', url: 'https://example.org/' }] }).some((f) => f.at === 'pages[0]'));
  assert.ok(faultsOf({ pages: [{ name: 'p', url: 'https://elsewhere.example/', earns: 'session' }] }).some((f) => f.at === 'pages[0].url'));
  assert.deepEqual(faultsOf({ pages: [{ name: 'p', url: 'https://example.org/', earns: 'session', hosts: ['fonts.example.net'] }] }), [], 'hosts its page itself loads from');
  assert.ok(faultsOf({ pages: [{ name: 'p', url: 'https://example.org/', earns: 'session', hosts: ['*'] }] }).some((f) => f.at.startsWith('pages[0].hosts')));
  const earning = (on: unknown[]) => faultsOf({ pages: [{ name: 'p', url: 'https://example.org/', run: 'f', routes: ['t'], earns: { from: 't', param: 'k', on, refused: [403] } }] }).map((f) => f.at);
  assert.deepEqual(earning(['api.example.org', 'api.example.org/data/', { match: 'api.example.org/detail/', method: 'POST', path: '/detail/{id}/{key}' }]), [],
    'a token goes on a host, a path\'s start, or requests named as a bucket names them');
  assert.deepEqual(earning(['*/data/', { match: '*' }, { match: 'api.example.org/', path: 'detail/{id}' }]),
    ['pages[0].earns.on[0]', 'pages[0].earns.on[1].match', 'pages[0].earns.on[2].path']);
  assert.deepEqual(earning([{ match: 'api.example.org/', method: 'PUT' }]), ['pages[0].earns'], 'a GET or a POST');
  assert.ok(faultsOf({ filters: [{ id: 'a', name: 'A', kind: 'one' }], search: {} }).some((f) => f.at === 'filters[0].options'));
  assert.ok(faultsOf({ filters: [{ id: 'a', name: 'A', kind: 'toggle' }] }).some((f) => f.at === 'search'));
  assert.ok(faultsOf({ refs: { item: {}, chapter: { reads: ['{home}/c/{ref}'] } } }).some((f) => f.at === 'refs.chapter.of'));
  assert.ok(faultsOf({ continuity: { pageKey: 'ex://{ref}/{n}' } }).some((f) => f.at === 'continuity.pageKey'));
  assert.deepEqual(faultsOf({ continuity: { pageKey: 'https://example.org/{extra.media_id}/{n}.{ext}' } }), [], 'a page key may name a value the gallery keeps');
  assert.ok(faultsOf({ refs: { item: { link: '{home}/g/{extra.media_id}' } } }).some((f) => f.at === 'refs.item.link'), 'no other template may');
});

test('S4.7 a check a person passes names the page they pass it on, where no site page earns the pass', () => {
  const check = { is: 'check', status: 403, text: 'captcha' };
  assert.deepEqual(faultsOf({ signs: [check] }).map((f) => [f.at, f.point]), [['signs[0].page', 'S4.7']]);
  assert.deepEqual(faultsOf({ signs: [{ ...check, page: 'https://example.org/' }] }), []);
  assert.deepEqual(faultsOf({ signs: [check], pages: [{ name: 'pass', url: 'https://example.org/', earns: 'session' }] }), [], 'a page that earns the pass is the page');
  assert.deepEqual(faultsOf({ signs: [{ ...check, page: 'https://elsewhere.example/' }] }).map((f) => f.at), ['signs[0].page'], 'on a declared host');
  assert.deepEqual(faultsOf({ signs: [{ is: 'banned', status: 403, page: 'https://example.org/' }] }).map((f) => f.at), ['signs[0].page'], 'only a check has one');
  assert.deepEqual(faultsOf({ signs: [{ ...check, page: '{url}' }] }), [], 'the address of the request that met it');
  assert.deepEqual(faultsOf({ signs: [{ ...check, page: '{home}/g' }] }).map((f) => f.at), ['signs[0].page'], 'and no other template');
});

test('S10.1 a site of a family takes its family\'s fields, and joins `site` key by key', () => {
  const family = { spec: '1.0', kind: 'series', lists: ['latest'], site: { listPath: '/manga', dateFormat: 'MMM d' }, hosts: ['family.example'] };
  const site = { id: 'one', name: 'One', home: 'https://one.example.org', hosts: ['one.example.org'], family: 'fam', site: { listPath: '/series' } };
  assert.deepEqual(withFamily(site, family), { ...family, ...site, site: { listPath: '/series', dateFormat: 'MMM d' } });
});

test('what a manifest asks of a host, and the library\'s numbers where it gives none', () => {
  assert.deepEqual(needsOf({}), []);
  assert.deepEqual(needsOf({ pages: [{ name: 'p', url: 'https://example.org/', run: 'serve', routes: ['a'] }] }), ['page']);
  assert.deepEqual(needsOf({ pages: [{ name: 'p', url: 'https://example.org/', earns: 'session' }] }), ['page'], 'a check its page passes by itself');
  assert.deepEqual(needsOf({ pages: [{ name: 'p', url: 'https://example.org/', earns: 'session', check: true }] }), ['page', 'check'], 'one not every host\'s page passes');
  assert.deepEqual(needsOf({ pages: [{ name: 'p', url: 'https://example.org/', run: 'serve', routes: ['a'], check: true }] }), ['page', 'check'], 'a page that works only once the site\'s check is passed in it');
  assert.deepEqual(paceOf({ basis: { from: 'default' } }), { interval: 1000, jitter: 0, images: 3, concurrency: 1 });
  assert.deepEqual(ratesOf({ pages: 5 }), { ahead: 2, pages: 5, jobs: 2 });
});

test('a published manifest is its author\'s with what the release job added, each part checked', () => {
  const added = { version: 3, calls: ['list', 'item'], needs: [], sourceHash: 'ab'.repeat(32) };
  assert.deepEqual(publishedFaults({ ...manifest(), ...added }), []);
  assert.deepEqual(manifestFaults({ ...manifest(), ...added }).map((f) => f.at).sort(), ['calls', 'needs', 'sourceHash', 'version'], 'an author writes none of them');
  assert.deepEqual(publishedFaults(manifest()).map((f) => f.at).sort(), ['calls', 'needs', 'sourceHash', 'version'], 'a published one has them all');
  assert.deepEqual(publishedFaults({ ...manifest(), ...added, version: 0, calls: ['steal'], sourceHash: 'abc' }).map((f) => f.at).sort(), ['calls[0]', 'sourceHash', 'version']);
  assert.deepEqual(publishedFaults({ ...manifest({ id: 'Not An Id' }), ...added }).map((f) => f.at), ['id'], 'and its author\'s part is held to the schema');
  assert.equal(publishedFaults(null).length, 1);
});

test('S3.4 the kinds, looks and layout of spec 1.2: each with what it takes and no other, every filter placed once, and never under an older spec', () => {
  const one = { id: 'a', name: 'A' }, options = ['x', 'y'], group = (id: string, options: unknown[]) => ({ id, name: id, options });
  const at = (filters: unknown[], more: Record<string, unknown> = {}) => faultsOf({ spec: '1.2', search: {}, filters, ...more }).map((f) => f.at);
  assert.deepEqual(at([
    { id: 'b', name: 'B', kind: 'many', columns: 5, options: ['x', { id: 'y', name: 'Y', hint: 'What it is' }] }, { id: 'c', name: 'C', kind: 'many', look: 'search', options },
    { id: 'd', name: 'D', kind: 'one', look: 'segments', options }, { id: 'e', name: 'E', kind: 'range', of: 'number', min: 0, max: 5000 }, { id: 'f', name: 'F', kind: 'range', of: 'date' },
    { id: 'g', name: 'G', kind: 'number', of: 'year' }, { id: 'h', name: 'H', kind: 'words' }, { id: 'i', name: 'I', kind: 'date' },
    { id: 'tags', name: 'Tags', kind: 'tags', columns: 5, exclude: true, match: ['all', 'any'], matchOut: ['any', 'all'], groups: [group('genre', ['x']), group('theme', ['y'])] },
  ], { layout: [['b'], ['c', 'd'], ['e', 'f'], ['g', 'h'], ['i'], ['tags']] }), []);
  for (const [filter, wrong] of [
    [{ ...one, kind: 'range' }, 'filters[0].of'], [{ ...one, kind: 'number', of: 'date' }, 'filters[0].of'], [{ ...one, kind: 'range', of: 'date', max: 3 }, 'filters[0]'],
    [{ ...one, kind: 'many', look: 'segments', options }, 'filters[0].look'], [{ ...one, kind: 'one', columns: 3, options }, 'filters[0].columns'], [{ ...one, kind: 'many', columns: 9, options }, 'filters[0].columns'],
    [{ ...one, kind: 'words', options }, 'filters[0].options'], [{ ...one, kind: 'number', default: 3 }, 'filters[0].default'], [{ ...one, kind: 'tags' }, 'filters[0].groups'],
    [{ ...one, kind: 'tags', groups: [group('genre', ['x']), group('theme', ['x'])] }, 'filters[0].groups'], [{ ...one, kind: 'tags', matchOut: ['any'], groups: [group('genre', ['x'])] }, 'filters[0].matchOut'],
    [{ ...one, kind: 'many', exclude: true, options }, 'filters[0].exclude'],
  ] as const) assert.deepEqual(at([filter]), [wrong], JSON.stringify(filter));
  const toggles = [{ ...one, kind: 'toggle' }, { id: 'b', name: 'B', kind: 'toggle' }];
  assert.deepEqual([[['a']], [['a', 'b'], ['a']], [['a', 'c']]].map((layout) => at(toggles, { layout })), [['layout'], ['layout'], ['layout']]);
  assert.deepEqual(at([toggles[0], toggles[0]]), ['filters']);
  assert.deepEqual([{ spec: '1.1', filters: [{ ...one, kind: 'words' }] }, { spec: '1.1', filters: [toggles[0]], layout: [['a']] }].map((m) => faultsOf({ search: {}, ...m }).map((f) => f.at)), [['spec'], ['spec']]);
});
