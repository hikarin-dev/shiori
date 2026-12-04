// registry.test.mjs — the short id each built-in source shows for one of its items or chapters (registry.js
// `shortId`): the site's own id for it, never a whole address. Read from every ref the source's own cases expect
// (<id>.cases.mjs: its lists', searches', items' and chapters'), so a source added with cases is held to it too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES } from '../registry.js';

// Every `ref` anywhere in what a case expects.
function refs(value, found = new Set()) {
  if (Array.isArray(value)) for (const v of value) refs(v, found);
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (key === 'ref' && typeof v === 'string') found.add(v);
      else refs(v, found);
    }
  }
  return found;
}

test('every built-in source shows a short id for each ref its cases expect: the site\'s own, no address', async () => {
  for (const source of SOURCES) {
    assert.equal(typeof source.shortId, 'function', `${source.id} has a shortId`);
    const cases = (await import(`./${source.id}.cases.mjs`)).default;
    const seen = [...refs(cases.map((c) => c.expect))];
    assert.ok(seen.length, `${source.id}'s cases expect refs`);
    for (const ref of seen) {
      const id = source.shortId(ref);
      assert.match(id, /^[A-Za-z0-9_-]{1,24}$/, `${source.id}: ${ref} → ${id}`);
    }
  }
});

test('the ids themselves: a series\' number, an episode\'s after it; an episode\'s id from its page\'s address', () => {
  const own = (id) => SOURCES.find((s) => s.id === id).shortId;
  assert.equal(own('webtoon')('https://www.webtoons.com/en/fantasy/a-name/list?title_no=95'), '95');
  assert.equal(own('webtoon')('https://www.webtoons.com/en/fantasy/a-name/ep-3/viewer?title_no=95&episode_no=3'), '95-3');
  assert.equal(own('naver-webtoon')('https://comic.naver.com/webtoon/list?titleId=183559'), '183559');
  assert.equal(own('naver-webtoon')('https://comic.naver.com/webtoon/detail?titleId=183559&no=12'), '183559-12');
  assert.equal(own('shonen-jump-plus')('https://shonenjumpplus.com/episode/17106371853091617526'), '17106371853091617526');
  assert.equal(own('comic-days')('series:2550689798581136423'), '2550689798581136423');
});
