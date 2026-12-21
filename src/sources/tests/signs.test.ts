import test from 'node:test';
import assert from 'node:assert/strict';
import { meaning, readsText } from '../signs.ts';
import type { Sign } from '../types.ts';

const seen = (status: number, more: object = {}) => ({ url: new URL('https://example.org/a'), status, headers: {}, ...more });
const o = { home: 'https://example.org/', now: 1_000_000 };

test('L7.2 the library\'s own reading of a status', () => {
  assert.deepEqual(meaning([], seen(200), o), { is: 'ok' });
  assert.deepEqual(meaning([], seen(206), o), { is: 'ok' });
  assert.deepEqual(meaning([], seen(429), o), { is: 'throttled', until: null });
  assert.deepEqual(meaning([], seen(429, { headers: { 'retry-after': '12' } }), o), { is: 'throttled', until: 1_012_000 });
  assert.deepEqual(meaning([], seen(503, { headers: { 'retry-after': '5' } }), o), { is: 'throttled', until: 1_005_000 });
  assert.deepEqual(meaning([], seen(503), o), { is: 'unavailable' });
  assert.deepEqual(meaning([], seen(404), o), { is: 'not-found' });
  assert.deepEqual(meaning([], seen(410), o), { is: 'not-found' });
  assert.deepEqual(meaning([], seen(401), o), { is: 'sign-in' });
  assert.deepEqual(meaning([], seen(403), o), { is: 'unavailable' });
  assert.deepEqual(meaning([], seen(302, { location: 'https://example.org/b' }), o), { is: 'redirect' });
  assert.deepEqual(meaning([], seen(403), { ...o, see: [403] }), { is: 'ok' }, 'a status the source wants to see for itself');
});

test('S4.7 a sign is read before the library\'s own reading, every condition holding', () => {
  const signs: Sign[] = [
    { is: 'banned', status: 403, text: 'Your IP has been banned' },
    { is: 'check', status: [403, 503], header: 'cf-mitigated', value: 'challenge' },
    { is: 'sign-in', redirect: '{home}/login' },
    { is: 'quota', on: ['api.example.org'], status: 509 },
    { is: 'throttled', status: 200, text: 'slow down', wait: 90 },
    { is: 'throttled', status: 420, wait: { header: 'x-reset' } },
    { is: 'not-found', status: 200, empty: true },
  ];
  assert.ok(readsText(signs));
  assert.equal(meaning(signs, seen(403, { text: 'Sorry. Your IP has been banned.' }), o).is, 'banned');
  assert.equal(meaning(signs, seen(403, { text: 'Forbidden' }), o).is, 'unavailable');
  assert.equal(meaning(signs, seen(403, { headers: { 'cf-mitigated': 'challenge' } }), o).is, 'check');
  assert.equal(meaning(signs, seen(302, { location: 'https://example.org/login?next=%2Fa' }), o).is, 'sign-in', 'a redirect that is a signal is never followed');
  assert.equal(meaning(signs, seen(302, { location: 'https://example.org/elsewhere' }), o).is, 'redirect');
  assert.equal(meaning(signs, seen(509), o).is, 'unavailable', 'a sign for another host doesn\'t hold');
  assert.equal(meaning(signs, { ...seen(509), url: new URL('https://api.example.org/x') }, o).is, 'quota');
  assert.deepEqual(meaning(signs, seen(200, { text: 'please slow down' }), o), { is: 'throttled', until: 1_090_000 });
  assert.deepEqual(meaning(signs, seen(420, { headers: { 'x-reset': '1700000000' } }), o), { is: 'throttled', until: 1_700_000_000_000 });
  assert.equal(meaning(signs, seen(200, { text: '', length: 0 }), o).is, 'not-found');
  assert.equal(meaning(signs, seen(200, { text: 'fine', length: 4 }), o).is, 'ok');
  assert.equal(meaning(signs, seen(403, { headers: { 'cf-mitigated': 'challenge' } }), { ...o, see: [403] }).is, 'check', 'a sign comes before `see`');
});

test('S4.7 a check names the page a person passes it on: the sign\'s own, or the address of the answer that met it', () => {
  const fixed: Sign[] = [{ is: 'check', text: 'Are you human', page: 'https://example.org/' }];
  const asked: Sign[] = [{ is: 'check', text: 'Continue to the gallery', page: '{url}' }];
  const warned = { ...seen(200, { text: 'Continue to the gallery' }), url: new URL('https://example.org/g/12/ab/') };
  assert.deepEqual(meaning(fixed, seen(403, { text: 'Are you human?' }), o), { is: 'check', page: 'https://example.org/' });
  assert.deepEqual(meaning(asked, warned, o), { is: 'check', page: 'https://example.org/g/12/ab/' });
  assert.deepEqual(meaning([{ is: 'check', status: 403 }], seen(403), o), { is: 'check' }, 'a sign naming none names none');
});

test('S4.7 a sign\'s text is found whatever the case of either', () => {
  const signs: Sign[] = [{ is: 'check', status: 403, text: 'captcha' }, { is: 'banned', text: 'Your IP Has Been Banned' }];
  for (const text of ['Captcha required', 'CAPTCHA', 'please solve the captcha']) assert.equal(meaning(signs, seen(403, { text }), o).is, 'check', text);
  assert.equal(meaning(signs, seen(403, { text: 'your ip has been banned.' }), o).is, 'banned');
  assert.equal(meaning(signs, seen(403, { text: 'Forbidden' }), o).is, 'unavailable', 'words it doesn\'t hold still don\'t hold');
});
