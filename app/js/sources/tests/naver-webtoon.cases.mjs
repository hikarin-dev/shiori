// naver-webtoon.cases.mjs — naver-webtoon.js over hand-written answers (fixtures/naver-webtoon/) shaped as the
// site's API and viewer give them, with made-up series. The shape of a case: webtoon.cases.mjs. Run by
// app/tests/browser/sources.browser.mjs.
const SITE = 'https://comic.naver.com';
const API = `${SITE}/api`;
const SERIES = `${SITE}/webtoon/list?titleId=700004`;
const VIEWER = `${SITE}/webtoon/detail?titleId=700004&no=1`;
const COVER = 'https://image-comic.pstatic.net/webtoon/700004/thumbnail/thumbnail_IMAG21_tea.jpg';
const PAGE = 'https://image-comic.pstatic.net/webtoon/700004/1/20261105_made_up_IMAG01_1.jpg';
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PICTURE_HEADERS = { referer: 'https://comic.naver.com/' };
const ICO = [0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00];   // a made-up icon file's header
const BY = (...artists) => ({ details: { tags: artists.map((name) => ({ type: 'artist', name })) } });   // a card's authors

export default [
  {
    name: 'the popular list is the serials of the day the site names, most read first',
    call: 'list', args: ['popular'],
    answers: { [`${API}/webtoon/titlelist/weekday?order=user`]: 'weekday.json' },
    expect: { items: [
      { ref: SERIES, title: '목요일의 찻집', cover: COVER, ...BY('가상 작가') },
      { ref: `${SITE}/webtoon/list?titleId=700014`, title: '달빛 우체국', cover: 'https://image-comic.pstatic.net/webtoon/700014/thumbnail/thumbnail_IMAG21_post.jpg', ...BY('다른 작가', '그림 작가') },
    ], next: null },
    requests: [{ url: `${API}/webtoon/titlelist/weekday?order=user`, headers: {} }],
  },
  {
    name: 'the popular list with weekdays chosen is those days\' serials from the same answer, a day after another, a serial of several once',
    call: 'list', args: ['popular', null, false, { filters: { weekday: ['sun', 'thu', 'mon'] } }],
    answers: { [`${API}/webtoon/titlelist/weekday?order=user`]: 'weekday.json' },
    expect: { items: [
      { ref: `${SITE}/webtoon/list?titleId=700001`, title: '월요일의 등대', cover: 'https://image-comic.pstatic.net/webtoon/700001/thumbnail/thumbnail_IMAG21_monday.jpg', ...BY('가상 작가') },
      { ref: `${SITE}/webtoon/list?titleId=700014`, title: '달빛 우체국', cover: 'https://image-comic.pstatic.net/webtoon/700014/thumbnail/thumbnail_IMAG21_post.jpg', ...BY('다른 작가', '그림 작가') },
      { ref: SERIES, title: '목요일의 찻집', cover: COVER, ...BY('가상 작가') },
    ], next: null },
    requests: [{ url: `${API}/webtoon/titlelist/weekday?order=user`, headers: {} }],
  },
  {
    name: 'a weekday chosen that the answer lacks is a changed page',
    call: 'list', args: ['popular', null, false, { filters: { weekday: ['tue'] } }],
    answers: { [`${API}/webtoon/titlelist/weekday?order=user`]: 'weekday.json' },
    expect: { error: 'changed' },
  },
  {
    name: 'a weekday list without the day it names is a changed page',
    call: 'list', args: ['popular'],
    answers: { [`${API}/webtoon/titlelist/weekday?order=user`]: 'weekday-changed.json' },
    expect: { error: 'changed' },
  },
  {
    name: 'a search gives its part\'s series and, while there are more parts, the next',
    call: 'search', args: ['찻집'],
    answers: { [`${API}/search/webtoon?keyword=%EC%B0%BB%EC%A7%91&page=1`]: 'search-1.json' },
    expect: { items: [
      { ref: SERIES, title: '목요일의 찻집', cover: COVER, ...BY('가상 작가') },
      { ref: `${SITE}/webtoon/list?titleId=700020`, title: '찻잔 속 태풍', cover: 'https://image-comic.pstatic.net/webtoon/700020/thumbnail/thumbnail_IMAG21_storm.jpg', ...BY('다른 작가') },
    ], next: '2' },
  },
  {
    name: 'the last part of a search has no next',
    call: 'search', args: ['찻집', '2'],
    answers: { [`${API}/search/webtoon?keyword=%EC%B0%BB%EC%A7%91&page=2`]: 'search-2.json' },
    expect: { items: [
      { ref: `${SITE}/webtoon/list?titleId=700021`, title: '찻집 고양이', cover: 'https://image-comic.pstatic.net/webtoon/700021/thumbnail/thumbnail_IMAG21_cat.jpg', ...BY('세 번째 작가') },
    ], next: null },
  },
  {
    name: 'a search that finds nothing',
    call: 'search', args: ['nothing & more'],
    answers: { [`${API}/search/webtoon?keyword=nothing+%26+more&page=1`]: 'search-none.json' },
    expect: { items: [], next: null },
  },
  {
    name: 'a series: its title, cover and details (its authors as artists, its genres and tags as tags) from its info, its episodes part by part, paid ones locked, read top to bottom',
    call: 'item', args: [SERIES],
    answers: {
      [`${API}/article/list/info?titleId=700004`]: 'info.json',
      [`${API}/article/list?titleId=700004&page=1&sort=ASC`]: 'articles-1.json',
      [`${API}/article/list?titleId=700004&page=2&sort=ASC`]: 'articles-2.json',
    },
    expect: {
      ref: SERIES,   // (the series' own page, the ref it was asked by: the engine's)
      title: '목요일의 찻집',
      cover: COVER,
      details: { tags: [{ type: 'artist', name: '가상 작가' }, { type: 'tag', name: '일상' }, { type: 'tag', name: '힐링' }] },
      direction: 'vertical',
      chapters: [
        { ref: VIEWER, title: '1화. 첫 손님', locked: false },
        { ref: `${SITE}/webtoon/detail?titleId=700004&no=2`, title: '2화. 비 오는 날', locked: false },
        { ref: `${SITE}/webtoon/detail?titleId=700004&no=3`, title: '3화. 단골', locked: true },
        { ref: `${SITE}/webtoon/detail?titleId=700004&no=4`, title: '4화. 미리 보기', locked: true },
      ],
    },
    requests: [
      { url: `${API}/article/list/info?titleId=700004`, headers: {} },
      { url: `${API}/article/list?titleId=700004&page=1&sort=ASC`, headers: {} },
      { url: `${API}/article/list?titleId=700004&page=2&sort=ASC`, headers: {} },
    ],
  },
  {
    name: 'a series refused to a visitor no one signed in as wants a sign-in',
    call: 'item', args: [SERIES],
    answers: { [`${API}/article/list/info?titleId=700004`]: 'info.json', [`${API}/article/list?titleId=700004&page=1&sort=ASC`]: { status: 401 } },
    expect: { error: 'sign-in' },
  },
  {
    name: 'an address that is not a series\' is not found, and nothing is asked',
    call: 'item', args: [`${SITE}/webtoon`],
    answers: {},
    expect: { error: 'not-found' },
    requests: [],
  },
  {
    name: 'a series\' info with no title is a changed page',
    call: 'item', args: [SERIES],
    answers: { [`${API}/article/list/info?titleId=700004`]: 'info-untitled.json' },
    expect: { error: 'changed' },
  },
  {
    name: 'an episode\'s pages are its viewer\'s pictures, without the age rating before them',
    call: 'pages', args: [VIEWER],
    answers: { [VIEWER]: 'viewer.html' },
    expect: [PAGE, PAGE.replace('_1.jpg', '_2.jpg'), PAGE.replace('_1.jpg', '_3.jpg')],
  },
  {
    name: 'a viewer with no pictures is a changed page',
    call: 'pages', args: [VIEWER],
    answers: { [VIEWER]: 'viewer-empty.html' },
    expect: { error: 'changed' },
  },
  {
    name: 'a page\'s picture is fetched with the site as its Referer, and kept as served',
    call: 'page', args: [PAGE],
    answers: { [PAGE]: { bytes: JPEG } },
    expect: { bytes: JPEG, type: 'image/jpeg' },
    requests: [{ url: PAGE, headers: PICTURE_HEADERS }],
  },
  {
    name: 'a cover too',
    call: 'cover', args: [COVER],
    answers: { [COVER]: { bytes: JPEG } },
    expect: { bytes: JPEG, type: 'image/jpeg' },
    requests: [{ url: COVER, headers: PICTURE_HEADERS }],
  },
  {
    name: 'its icon: the one its pages link, kept as served',
    call: 'icon', args: [],
    answers: { 'https://shared-comic.pstatic.net/favicon/favicon_96x96.ico': { bytes: ICO } },
    expect: { bytes: ICO, type: 'image/x-icon' },
    requests: [{ url: 'https://shared-comic.pstatic.net/favicon/favicon_96x96.ico', headers: PICTURE_HEADERS }],
  },
  {
    name: 'an episode\'s own page is its viewer, asked of no one',
    call: 'link', args: [VIEWER],
    answers: {},
    expect: VIEWER,
    requests: [],
  },
  {
    name: 'a pasted series\' list is that series',
    call: 'reads', args: [`${SERIES}&tab=thu`],
    answers: {},
    expect: { source: 'naver-webtoon', ref: SERIES },
    requests: [],
  },
  {
    name: 'a pasted episode\'s viewer, on the mobile site too, is its series',
    call: 'reads', args: ['https://m.comic.naver.com/webtoon/detail?titleId=700004&no=3'],
    answers: {},
    expect: { source: 'naver-webtoon', ref: SERIES },
    requests: [],
  },
  ...[`${SITE}/bestChallenge/list?titleId=700004`, `${SITE}/webtoon/list`, `${SITE}/webtoon/list?titleId=x7`].map((address) => ({
    name: `an address that is none of its items' pages is no one's: ${address}`,
    call: 'reads', args: [address],
    answers: {},
    expect: null,
    requests: [],
  })),
  {
    name: 'someone signed in: the site says so, as its pages ask, and names no one',
    call: 'account', args: [],
    answers: { [`${API}/login/status`]: 'login-in.json' },
    expect: { name: '' },
    requests: [{ url: `${API}/login/status`, headers: {} }],
  },
  {
    name: 'no one signed in',
    call: 'account', args: [],
    answers: { [`${API}/login/status`]: 'login-out.json' },
    expect: null,
  },
  {
    name: 'a sign-in status that no longer says whether anyone is signed in is a changed page',
    call: 'account', args: [],
    answers: { [`${API}/login/status`]: 'login-changed.json' },
    expect: { error: 'changed' },
  },
];
