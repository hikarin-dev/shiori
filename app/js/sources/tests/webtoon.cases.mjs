// webtoon.cases.mjs — webtoon.js over hand-written pages (fixtures/webtoon/) shaped as the site's are, with
// made-up series. Each case: the engine call (`call`, `args`), what each address answers (a fixture's name; or
// { status }; or { bytes } for a picture), and what the call gives (`expect`: its answer, or { error: code }),
// and, where it matters, the requests it made (`requests`). Run by app/tests/browser/sources.browser.mjs.
const SITE = 'https://www.webtoons.com';
const RANKING = `${SITE}/en/ranking/popular`;
const SERIES = `${SITE}/en/fantasy/the-lantern-keeper/list?title_no=101`;
const EPISODES = 'https://m.webtoons.com/api/v1/webtoon/101/episodes?pageSize=99999';
const VIEWER = `${SITE}/en/fantasy/the-lantern-keeper/episode-1/viewer?title_no=101&episode_no=1`;
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PICTURE_HEADERS = { referer: 'https://www.webtoons.com/' };
const ICON = 'https://webtoons-static.pstatic.net/image/favicon/favicon.ico';
const ICO = [0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00];   // a made-up icon file's header

export default [
  {
    name: 'the popular list is the ranking\'s series, each by its page, title and poster',
    call: 'list', args: ['popular'],
    answers: { [RANKING]: 'ranking.html' },
    expect: { items: [
      { ref: SERIES, title: 'The Lantern Keeper', cover: 'https://webtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=q90', details: { tags: [{ type: 'tag', name: 'Fantasy' }] } },
      { ref: `${SITE}/en/romance/tea-for-two-moons/list?title_no=202`, title: 'Tea for Two Moons', cover: 'https://webtoon-phinf.pstatic.net/20260102_2/moons_JPEG/Thumb_Poster_202.jpg?type=q90' },
    ], next: null },
    requests: [{ url: RANKING, headers: {} }],
  },
  {
    name: 'the popular list with a genre chosen is that genre\'s page, most read first, its cards\' authors as artists',
    call: 'list', args: ['popular', null, false, { filters: { genre: 'romance' } }],
    answers: { [`${SITE}/en/genres/romance?sortOrder=MANA`]: 'genre.html' },
    expect: { items: [
      { ref: `${SITE}/en/romance/tea-for-two-moons/list?title_no=202`, title: 'Tea for Two Moons', cover: 'https://webtoon-phinf.pstatic.net/20260102_2/moons_JPEG/Thumb_Poster_202.jpg?type=q90',
        details: { tags: [{ type: 'artist', name: 'A. Writer' }, { type: 'artist', name: 'B. Artist' }] } },
      { ref: SERIES, title: 'The Lantern Keeper', cover: 'https://webtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=q90', details: { tags: [{ type: 'artist', name: 'C. Maker' }] } },
    ], next: null },
    requests: [{ url: `${SITE}/en/genres/romance?sortOrder=MANA`, headers: {} }],
  },
  {
    name: 'every genre (the filter\'s default) is the ranking',
    call: 'list', args: ['popular', null, false, { filters: { genre: 'all' } }],
    answers: { [RANKING]: 'ranking.html' },
    expect: { items: [
      { ref: SERIES, title: 'The Lantern Keeper', cover: 'https://webtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=q90', details: { tags: [{ type: 'tag', name: 'Fantasy' }] } },
      { ref: `${SITE}/en/romance/tea-for-two-moons/list?title_no=202`, title: 'Tea for Two Moons', cover: 'https://webtoon-phinf.pstatic.net/20260102_2/moons_JPEG/Thumb_Poster_202.jpg?type=q90' },
    ], next: null },
    requests: [{ url: RANKING, headers: {} }],
  },
  {
    name: 'a genre\'s page with no series on it is a changed page',
    call: 'list', args: ['popular', null, false, { filters: { genre: 'drama' } }],
    answers: { [`${SITE}/en/genres/drama?sortOrder=MANA`]: 'ranking-changed.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'a ranking with no series on it is a changed page',
    call: 'list', args: ['popular'],
    answers: { [RANKING]: 'ranking-changed.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'a search gives its page\'s series and, while the results go on, the next page',
    call: 'search', args: ['moon'],
    answers: { [`${SITE}/en/search/originals?keyword=moon&page=1`]: 'search-1.html' },
    expect: { items: [
      { ref: `${SITE}/en/romance/tea-for-two-moons/list?title_no=202`, title: 'Tea for Two Moons', cover: 'https://webtoon-phinf.pstatic.net/20260102_2/moons_JPEG/Thumb_Poster_202.jpg?type=q90', details: { tags: [{ type: 'artist', name: 'A. Writer' }] } },
      { ref: `${SITE}/en/drama/moonlit-bakery/list?title_no=404`, title: 'Moonlit Bakery', cover: null },
    ], next: '2' },
  },
  {
    name: 'the last page of a search has no next',
    call: 'search', args: ['moon', '2'],
    answers: { [`${SITE}/en/search/originals?keyword=moon&page=2`]: 'search-2.html' },
    expect: { items: [
      { ref: `${SITE}/en/sf/moon-relay/list?title_no=505`, title: 'Moon Relay', cover: 'https://webtoon-phinf.pstatic.net/20260105_5/relay_JPEG/Thumb_Poster_505.jpg?type=q90' },
    ], next: null },
  },
  {
    name: 'a search that finds nothing',
    call: 'search', args: ['nothing & more'],
    answers: { [`${SITE}/en/search/originals?keyword=nothing+%26+more&page=1`]: 'search-none.html' },
    expect: { items: [], next: null },
  },
  {
    name: 'a series: its title, cover, authors (as artists) and genre (a tag) from its page, its episodes from the mobile list, read top to bottom',
    call: 'item', args: [SERIES],
    answers: { [SERIES]: 'series.html', [EPISODES]: 'episodes.json' },
    expect: {
      ref: SERIES,   // (the series' own page, the ref it was asked by: the engine's)
      title: 'The Lantern Keeper',
      cover: 'https://swebtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=crop540_540',
      direction: 'vertical',
      details: { tags: [{ type: 'artist', name: 'A. Writer' }, { type: 'artist', name: 'B. Artist' }, { type: 'tag', name: 'Fantasy' }] },
      chapters: [
        { ref: VIEWER, title: 'Episode 1', locked: false },
        { ref: `${SITE}/en/fantasy/the-lantern-keeper/episode-2/viewer?title_no=101&episode_no=2`, title: 'Episode 2', locked: false },
        { ref: `${SITE}/en/fantasy/the-lantern-keeper/s2-episode-3/viewer?title_no=101&episode_no=3`, title: '(S2) Episode 3', locked: false },
      ],
    },
    requests: [{ url: SERIES, headers: {} }, { url: EPISODES, headers: {} }],
  },
  {
    name: 'an address that is not a series\' page is not found, and nothing is asked',
    call: 'item', args: [`${SITE}/en/notice`],
    answers: {},
    expect: { error: 'not-found' },
    requests: [],
  },
  {
    name: 'a series page with no title is a changed page',
    call: 'item', args: [SERIES],
    answers: { [SERIES]: 'series-untitled.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'a series gone from the site is not found',
    call: 'item', args: [SERIES],
    answers: { [SERIES]: { status: 404 } },
    expect: { error: 'not-found' },
  },
  {
    name: 'an episode\'s pages are its viewer\'s pictures, each as it was put up',
    call: 'pages', args: [VIEWER],
    answers: { [VIEWER]: 'viewer.html' },
    expect: [
      'https://webtoon-phinf.pstatic.net/20260101_11/0001_JPEG/lantern_ep1_0001.jpg',
      'https://webtoon-phinf.pstatic.net/20260101_12/0002_JPEG/lantern_ep1_0002.jpg',
      'https://webtoon-phinf.pstatic.net/20260101_13/0003_PNG/lantern_ep1_0003.png',
    ],
  },
  {
    name: 'a viewer with no pictures is a changed page',
    call: 'pages', args: [VIEWER],
    answers: { [VIEWER]: 'viewer-empty.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'a page\'s picture is fetched with the site as its Referer, and kept as served',
    call: 'page', args: ['https://webtoon-phinf.pstatic.net/20260101_11/0001_JPEG/lantern_ep1_0001.jpg'],
    answers: { 'https://webtoon-phinf.pstatic.net/20260101_11/0001_JPEG/lantern_ep1_0001.jpg': { bytes: JPEG } },
    expect: { bytes: JPEG, type: 'image/jpeg' },
    requests: [{ url: 'https://webtoon-phinf.pstatic.net/20260101_11/0001_JPEG/lantern_ep1_0001.jpg', headers: PICTURE_HEADERS }],
  },
  {
    name: 'a cover too',
    call: 'cover', args: ['https://swebtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=crop540_540'],
    answers: { 'https://swebtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=crop540_540': { bytes: JPEG } },
    expect: { bytes: JPEG, type: 'image/jpeg' },
    requests: [{ url: 'https://swebtoon-phinf.pstatic.net/20260101_1/lantern_JPEG/Thumb_Poster_101.jpg?type=crop540_540', headers: PICTURE_HEADERS }],
  },
  {
    name: 'its icon: the site\'s own, kept as served',
    call: 'icon', args: [],
    answers: { [ICON]: { bytes: ICO } },
    expect: { bytes: ICO, type: 'image/x-icon' },
    requests: [{ url: ICON, headers: PICTURE_HEADERS }],
  },
  {
    name: 'a page answered in its icon\'s place is no icon',
    call: 'icon', args: [],
    answers: { [ICON]: 'ranking.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'an episode\'s own page is its viewer, asked of no one',
    call: 'link', args: [VIEWER],
    answers: {},
    expect: VIEWER,
    requests: [],
  },
  {
    name: 'a pasted series\' page is that series',
    call: 'reads', args: [`${SERIES}&page=2`],
    answers: {},
    expect: { source: 'webtoon', ref: SERIES },
    requests: [],
  },
  {
    name: 'a pasted episode\'s viewer, on the mobile site too, is its series',
    call: 'reads', args: ['https://m.webtoons.com/en/fantasy/the-lantern-keeper/episode-1/viewer?title_no=101&episode_no=1'],
    answers: {},
    expect: { source: 'webtoon', ref: SERIES },
    requests: [],
  },
  ...['https://www.webtoons.com/fr/fantasy/the-lantern-keeper/list?title_no=101', 'https://www.webtoons.com/en/canvas/a-sketch/list?title_no=909',
    'https://www.webtoons.com/en/ranking/popular', 'https://www.webtoons.com/en/fantasy/the-lantern-keeper/list'].map((address) => ({
    name: `an address that is none of its items' pages is no one's: ${address}`,
    call: 'reads', args: [address],
    answers: {},
    expect: null,
    requests: [],
  })),
  {
    name: 'no accounts: who is signed in is no one, asked of no one',
    call: 'account', args: [],
    answers: {},
    expect: null,
    requests: [],
  },
];
