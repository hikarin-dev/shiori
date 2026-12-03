// gigaviewer.family.mjs — the cases of every site gigaviewer.js serves (each site's <id>.cases.mjs is these, for its
// registry entry), over one set of hand-written pages (fixtures/gigaviewer/) shaped as the sites' are, with made-up
// series; a page's `{origin}` is the site's. The shape of a case: webtoon.cases.mjs. A shuffled page is a made-up
// picture (png.mjs) shuffled as the viewer serves one; put back, it must be the picture, pixel for pixel.
import { SOURCES } from '../registry.js';
import { picture, png } from './png.mjs';

const F = (name) => `../gigaviewer/${name}`;   // (the fixtures are the family's, not one site's)
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// What series-weekdays.html lists under each day: [episode, title] (Thursday two).
const BY_DAY = {
  monday: [['91001', '月の砂漠']], tuesday: [['91002', '火の鳥小屋']], wednesday: [['91003', '水底の庭']],
  thursday: [['91004', '木漏れ日食堂'], ['92001', '二度目の木曜']], friday: [['91005', '金魚の夜']], saturday: [['91006', '土の器']],
  sunday: [['91007', '日向の猫']],
};
// What a site whose cards name their magazines (its `label`) lists in its own series list (series-<id>.html): for
// each set of magazines chosen, the cards kept, [episode, title]; and whether its cards name their authors.
const BY_MAGAZINE = {
  'sunday-webry': { authors: true, cases: [
    [['サンデーうぇぶり'], [['84001', '春の灯'], ['84002', '夏の灯']]],
    [['てれびくん', '少年サンデー'], [['84002', '夏の灯'], ['84004', '冬の灯']]],
    [['ちゃおプラス'], []],
  ] },
  'comic-zenon': { authors: false, cases: [
    [['ぜにょん'], [['85001', '星の灯'], ['85003', '雪の灯']]],
    [['タタン', 'ゼノン'], [['85002', '月の灯'], ['85004', '雨の灯']]],
  ] },
};
// The authors episode.html's header names (each after its role), as an item's details give them.
const ITEM_AUTHORS = { details: { tags: [{ type: 'artist', name: '架空の原作' }, { type: 'artist', name: '架空の作画' }] } };
const AUTHOR = { details: { tags: [{ type: 'artist', name: '架空の作者' }] } };   // the author the list's cards name
const THUMB = (id) => `https://cdn-scissors.gigaviewer.com/image/scale/made-up-${id}/enlarge=0;height=216;quality=90;width=216/https%3A%2F%2Fcdn-img.example%2Fpublic%2Fseries-thumbnail%2F${id}-made-up`;

// A 203 × 301 picture (its grid 192 × 288, so strips of 11 and 13 pixels outside it), and the same shuffled: each of
// its 4 × 4 cells of 48 × 72 where the cell across the diagonal from it is, the strips where they are.
const [W, H] = [203, 301];
const whole = picture(W, H);
const shuffled = whole.slice();
for (let row = 0; row < 4; row++) {
  for (let column = 0; column < 4; column++) {
    for (let y = 0; y < 72; y++) {
      const from = ((column * 72 + y) * W + row * 48) * 4, to = ((row * 72 + y) * W + column * 48) * 4;
      shuffled.set(whole.subarray(from, from + 48 * 4), to);
    }
  }
}

export function casesFor(id) {
  const { site, lists, signIn } = SOURCES.find((s) => s.id === id);
  const root = site.root, origin = new URL(root).origin;
  const EPISODE = `${origin}/episode/81001`;
  const LIST = new URL(site.list, root).href;
  const PRODUCTS = (offset) => `${root}api/viewer/pagination_readable_products?type=episode&aggregate_id=S81&sort_order=asc&offset=${offset}`;
  const PAGE = 'https://cdn-img.example/public/page/2/81001-p1';
  const SERIES = 'series:S81';   // the series' lasting ref: its id in the episodes' data
  const today = WEEKDAYS[new Date(Date.now() + 9 * 3600_000).getUTCDay()];
  const episodes = (from, to, locked) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
    .map((n) => ({ ref: `${origin}/episode/81${String(n).padStart(3, '0')}`, title: `第${n}話`, locked: locked.includes(n) }));

  return [
    {
      name: 'the ongoing list is the series list\'s cards, each by an episode, its title and its thumbnail',
      call: 'list', args: ['ongoing'],
      answers: { [LIST]: F(site.weekdays ? 'series-weekdays.html' : 'series.html') },
      expect: site.weekdays
        ? { items: Object.values(BY_DAY).flat().map(([n, title]) => ({ ref: `${origin}/episode/${n}`, title, cover: THUMB(n), ...AUTHOR })), next: null }
        : { items: [
          { ref: EPISODE, title: '灯台守の娘', cover: 'https://cdn-scissors.gigaviewer.com/image/scale/made-up-81001/enlarge=0;height=528;type=max;version=1;width=528/https%3A%2F%2Fcdn-img.example%2Fpublic%2Fseries-thumbnail%2F81001-made-up',
            details: { tags: [{ type: 'artist', name: '架空の原作' }, { type: 'artist', name: '架空の作画' }] } },
          { ref: `${origin}/episode/81002`, title: '風見鶏の約束', cover: 'https://cdn-scissors.gigaviewer.com/image/scale/made-up-81002/height=528;width=528/https%3A%2F%2Fcdn-img.example%2Fpublic%2Fseries-thumbnail%2F81002-made-up' },
          { ref: `${origin}/episode/81003`, title: '潮騒ラジオ', cover: 'https://cdn-img.example/public/series-thumbnail/81003-made-up' },
          { ref: `${origin}/episode/81004`, title: '影の図書館', cover: 'https://cdn-img.example/public/series-thumbnail/81004-made-up?w=1,2' },
        ], next: null },
      requests: [{ url: LIST, headers: {} }],
    },
    {
      name: 'a series list with no cards is a changed page',
      call: 'list', args: ['ongoing'],
      answers: { [LIST]: F('series-empty.html') },
      expect: { error: 'changed' },
    },
    ...(site.weekdays ? [{
      name: 'the ongoing list with weekdays chosen is the serials the series list puts under those, a day after another',
      call: 'list', args: ['ongoing', null, false, { filters: { weekday: ['thu', 'mon'] } }],
      answers: { [LIST]: F('series-weekdays.html') },
      expect: { items: [...BY_DAY.monday, ...BY_DAY.thursday].map(([n, title]) => ({ ref: `${origin}/episode/${n}`, title, cover: THUMB(n), ...AUTHOR })), next: null },
      requests: [{ url: LIST, headers: {} }],
    }] : []),
    ...(site.label ? BY_MAGAZINE[id].cases.map(([magazines, kept]) => ({
      name: `the ongoing list with ${magazines.join(' and ')} chosen is the cards naming ${magazines.length > 1 ? 'either' : 'it'}${kept.length ? '' : ': none, and no changed page'}`,
      call: 'list', args: ['ongoing', null, false, { filters: { magazine: magazines } }],
      answers: { [LIST]: F(`series-${id}.html`) },
      expect: { items: kept.map(([n, title]) => ({ ref: `${origin}/episode/${n}`, title, cover: `https://cdn-img.example/public/series-thumbnail/${n}-made-up`,
        ...(BY_MAGAZINE[id].authors ? AUTHOR : {}) })), next: null },
    })) : []),
    ...(lists.includes('latest') ? [
      {
        name: 'the latest list is the serials the series list puts under today in Japan',
        call: 'list', args: ['latest'],
        answers: { [LIST]: F('series-weekdays.html') },
        expect: { items: BY_DAY[today].map(([n, title]) => ({ ref: `${origin}/episode/${n}`, title, cover: THUMB(n), ...AUTHOR })), next: null },
      },
      {
        name: 'a series list with nothing under today is a changed page',
        call: 'list', args: ['latest'],
        answers: { [LIST]: F('series.html') },
        expect: { error: 'changed' },
      },
    ] : []),
    {
      name: 'a search gives the series whose thumbnails link an episode, named by their pictures',
      call: 'search', args: ['灯台'],
      answers: { [`${root}search?q=%E7%81%AF%E5%8F%B0`]: F('search.html') },
      expect: { items: [
        { ref: EPISODE, title: '灯台守の娘', cover: 'https://cdn-img.example/public/series-thumbnail/81001-made-up?1' },
        { ref: `${origin}/episode/82001`, title: '灯台下暗し', cover: 'https://cdn-img.example/public/series-thumbnail/82001-made-up?1' },
      ], next: null },
    },
    {
      name: 'a search that finds nothing',
      call: 'search', args: ['なし'],
      answers: { [`${root}search?q=%E3%81%AA%E3%81%97`]: F('search-none.html') },
      expect: { items: [], next: null },
    },
    {
      name: 'a series: its lasting ref and title, the picture its thumbnail is reduced from, its direction and its authors (as artists, their roles left out) from an episode, its episodes part by part, the ones not readable free locked',
      call: 'item', args: [EPISODE],
      answers: { [EPISODE]: F('episode.html'), [PRODUCTS(0)]: F('products-1.json'), [PRODUCTS(50)]: F('products-2.json') },
      expect: {
        ref: SERIES,
        title: '灯台守の娘',
        cover: 'https://cdn-img.example/public/series-thumbnail/81-made-up?17',
        direction: 'rtl',
        ...ITEM_AUTHORS,
        chapters: [...episodes(1, 50, [3, 4]), ...episodes(51, 52, [52])],
      },
      requests: [{ url: EPISODE, headers: {} }, { url: PRODUCTS(0), headers: {} }, { url: PRODUCTS(50), headers: {} }],
    },
    {
      name: 'the same series asked by another of its episodes: the same lasting ref, title and episodes; reading left to right, a thumbnail not reduced its cover as it is; a page naming no authors, no details',
      call: 'item', args: [`${origin}/episode/81002`],
      answers: { [`${origin}/episode/81002`]: F('episode-whole.html'), [PRODUCTS(0)]: F('products-1.json'), [PRODUCTS(50)]: F('products-2.json') },
      expect: { ref: SERIES, title: '灯台守の娘', cover: 'https://cdn-img.example/public/series-thumbnail/81-made-up', direction: 'ltr',
        chapters: [...episodes(1, 50, [3, 4]), ...episodes(51, 52, [52])] },
      requests: [{ url: `${origin}/episode/81002`, headers: {} }, { url: PRODUCTS(0), headers: {} }, { url: PRODUCTS(50), headers: {} }],
    },
    {
      name: 'the same series asked by its lasting ref: its episodes first, then the first one\'s data, as many requests',
      call: 'item', args: [SERIES],
      answers: { [PRODUCTS(0)]: F('products-1.json'), [PRODUCTS(50)]: F('products-2.json'), [EPISODE]: F('episode.html') },
      expect: {
        ref: SERIES,
        title: '灯台守の娘',
        cover: 'https://cdn-img.example/public/series-thumbnail/81-made-up?17',
        direction: 'rtl',
        ...ITEM_AUTHORS,
        chapters: [...episodes(1, 50, [3, 4]), ...episodes(51, 52, [52])],
      },
      requests: [{ url: PRODUCTS(0), headers: {} }, { url: PRODUCTS(50), headers: {} }, { url: EPISODE, headers: {} }],
    },
    {
      name: 'a lasting ref whose list holds no episode is not found',
      call: 'item', args: [SERIES],
      answers: { [PRODUCTS(0)]: F('products-none.json') },
      expect: { error: 'not-found' },
    },
    {
      name: 'a lasting ref with no id is not found, and nothing is asked',
      call: 'item', args: ['series:'],
      answers: {},
      expect: { error: 'not-found' },
      requests: [],
    },
    {
      name: 'an episode of no series is not found',
      call: 'item', args: [`${origin}/episode/83001`],
      answers: { [`${origin}/episode/83001`]: F('episode-oneshot.html') },
      expect: { error: 'not-found' },
    },
    {
      name: 'an address that is not an episode\'s page of the site is not found, and nothing is asked',
      call: 'item', args: [`${origin}/series`],
      answers: {},
      expect: { error: 'not-found' },
      requests: [],
    },
    {
      name: 'a page that carries no episode is a changed page',
      call: 'item', args: [EPISODE],
      answers: { [EPISODE]: F('episode-none.html') },
      expect: { error: 'changed' },
    },
    {
      name: 'an episode\'s pages are its own pictures, past its ads and links, each saying it is shuffled',
      call: 'pages', args: [EPISODE],
      answers: { [EPISODE]: F('episode.html') },
      expect: [{ src: PAGE, shuffled: true }, { src: PAGE.replace('-p1', '-p2'), shuffled: true }],
    },
    {
      name: 'an episode served whole says so of its pages',
      call: 'pages', args: [`${origin}/episode/81002`],
      answers: { [`${origin}/episode/81002`]: F('episode-whole.html') },
      expect: [{ src: 'https://cdn-img.example/public/page/2/81002-p1', shuffled: false }, { src: 'https://cdn-img.example/public/page/2/81002-p2', shuffled: false }],
    },
    {
      name: 'an episode whose pages are not shown to a visitor wants a sign-in',
      call: 'pages', args: [`${origin}/episode/81003`],
      answers: { [`${origin}/episode/81003`]: F('episode-locked.html') },
      expect: { error: 'sign-in' },
    },
    {
      name: 'a shuffled page is put back, its strips outside the grid where they are, and kept without loss at its size',
      call: 'page', args: [{ src: PAGE, shuffled: true }],
      answers: { [PAGE]: { bytes: png(W, H, shuffled) } },
      expect: { picture: { type: 'image/webp', width: W, height: H, like: png(W, H, whole) } },
      requests: [{ url: PAGE, headers: {} }],
    },
    {
      name: 'a page served whole is kept as served',
      call: 'page', args: [{ src: PAGE, shuffled: false }],
      answers: { [PAGE]: { bytes: JPEG } },
      expect: { bytes: JPEG, type: 'image/jpeg' },
    },
    {
      name: 'a cover as served',
      call: 'cover', args: [THUMB('81001')],
      answers: { [THUMB('81001')]: { bytes: JPEG } },
      expect: { bytes: JPEG, type: 'image/jpeg' },
      requests: [{ url: THUMB('81001'), headers: {} }],
    },
    {
      name: 'its icon: the site\'s own, from the address the registry gives it, kept as served',
      call: 'icon', args: [],
      answers: { [site.icon]: { bytes: PNG } },
      expect: { bytes: PNG, type: 'image/png' },
      requests: [{ url: site.icon, headers: {} }],
    },
    {
      name: 'an episode\'s own page is its ref, asked of no one',
      call: 'link', args: [EPISODE],
      answers: {},
      expect: EPISODE,
      requests: [],
    },
    {
      name: 'a series has no page of its own to open',
      call: 'link', args: [SERIES],
      answers: {},
      expect: null,
      requests: [],
    },
    {
      name: 'a pasted episode\'s page is its series, known by that episode',
      call: 'reads', args: [`${origin}/episode/81002?from=top`],
      answers: {},
      expect: { source: id, ref: `${origin}/episode/81002` },
      requests: [],
    },
    ...[`${origin}/series/81`, `${origin}/episode/81002/comments`, 'https://example.com/episode/81002'].map((address) => ({
      name: `an address that is none of its episodes' pages is no one's: ${address}`,
      call: 'reads', args: [address],
      answers: {},
      expect: null,
      requests: [],
    })),
    // Who is signed in: a site with accounts says so in my.json (an empty object for a visitor), naming no one; a site
    // without is asked nothing.
    ...(signIn ? [
      {
        name: 'someone signed in: my.json says so, and names no one',
        call: 'account', args: [],
        answers: { [`${root}my.json`]: F('my-in.json') },
        expect: { name: '' },
        requests: [{ url: `${root}my.json`, headers: {} }],
      },
      {
        name: 'no one signed in: my.json is empty',
        call: 'account', args: [],
        answers: { [`${root}my.json`]: F('my-out.json') },
        expect: null,
      },
      {
        name: 'a my.json that is no longer the status is a changed page',
        call: 'account', args: [],
        answers: { [`${root}my.json`]: F('my-changed.html') },
        expect: { error: 'changed' },
      },
    ] : [{
      name: 'no accounts: who is signed in is no one, asked of no one',
      call: 'account', args: [],
      answers: {},
      expect: null,
      requests: [],
    }]),
  ];
}
