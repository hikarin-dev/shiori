// registry.js — the app's built-in sources for the Browse page, as data (README.md: the module interface).
// Each: its id and name (in Latin letters, as every language but its own shows it; `names`: its name in the
// languages that write it otherwise, by the app's language codes); the hosts its requests may reach (https only: Shiori Desktop's main process
// refuses any other, desktop/source-fetch.js); its lists and whether it searches; whether the site has accounts
// to sign in with (no sign-in is built yet, and the page offers none);
// its pace (browse.js's gate: page loads one at a time `interval` ms apart plus up to `jitter`, `images`
// pictures at once); its module, loaded only when first used; and, for a module that serves several sites, the
// `site` it is opened with. Imports nothing: the desktop's main process reads it for the hosts, where there is no
// page to run a module in.
export const SOURCES = [
  {
    id: 'webtoon',
    name: 'WEBTOON',
    hosts: ['www.webtoons.com', 'm.webtoons.com', 'webtoon-phinf.pstatic.net', 'swebtoon-phinf.pstatic.net'],
    lists: ['popular'],
    search: true,
    signIn: false,
    // No published limit. Mihon's reader for it holds the episodes API to one request a second; every page
    // load here goes at that pace.
    pace: { interval: 1000, jitter: 250, images: 3 },
    load: () => import('./webtoon.js'),
  },
  {
    id: 'naver-webtoon',
    name: 'Naver Webtoon',
    names: { ko: '네이버 웹툰' },
    hosts: ['comic.naver.com', 'image-comic.pstatic.net'],
    lists: ['popular'],
    search: true,
    signIn: true,
    // No published limit, and Mihon's reader for it sets none: the first source's one page load a second.
    pace: { interval: 1000, jitter: 250, images: 3 },
    load: () => import('./naver-webtoon.js'),
  },
  // The sites on GigaViewer, one module (gigaviewer.js) with what differs as each one's `site`. Their hosts: the
  // site, its picture host (`cdn-img.` before the site's own, `cdn-ak-img.` for the first) and the image scaler its
  // cards' thumbnails come from. Each checked live (2026-12-03): its series list, its first series, that series'
  // first free episode's pages and first picture; none but the first has a weekday list.
  ...[
    ['shonen-jump-plus', 'Shonen Jump+', '少年ジャンプ＋', 'shonenjumpplus.com', { weekdays: true, cdn: ['cdn-ak-img'] }],
    ['tonarinoyj', 'Tonari no Young Jump', 'となりのヤングジャンプ', 'tonarinoyj.jp', { signIn: false }],
    ['comic-days', 'Comic Days', 'コミックDAYS', 'comic-days.com'],
    ['sunday-webry', 'Sunday Webry', 'サンデーうぇぶり', 'www.sunday-webry.com', { signIn: false }],
    ['comic-action', 'Web Action', 'webアクション', 'comic-action.com'],
    ['comic-zenon', 'Zenon Plus', 'ゼノンプラス', 'comic-zenon.com'],
    ['magcomi', 'MAGCOMI', 'マグコミ', 'magcomi.com'],
    ['kuragebunch', 'Kurage Bunch', 'くらげバンチ', 'kuragebunch.com', { list: 'series/kuragebunch' }],
    ['comic-gardo', 'Comic Gardo', 'コミックガルド', 'comic-gardo.com'],
    ['comic-earthstar', 'Comic Earth Star', 'コミック アース・スター', 'comic-earthstar.com'],
    ['comic-trail', 'Comic Trail', 'コミックトレイル', 'comic-trail.com', { signIn: false }],
  ].map(([id, name, ja, host, { weekdays = false, signIn = true, list = 'series', cdn = ['cdn-img'] } = {}]) => ({
    id, name,
    names: { ja },
    hosts: [host, ...cdn.map((prefix) => `${prefix}.${host}`), 'cdn-scissors.gigaviewer.com'],
    lists: weekdays ? ['latest', 'ongoing'] : ['ongoing'],
    search: true,
    signIn,
    // No published limit, and Mihon's readers for these sites set none: the first source's one page load a second.
    pace: { interval: 1000, jitter: 250, images: 3 },
    site: { root: `https://${host}/`, list, weekdays },
    load: () => import('./gigaviewer.js'),
  })),
];
