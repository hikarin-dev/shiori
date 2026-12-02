// registry.js — the app's built-in sources for the Browse page, as data (README.md: the module interface).
// Each: its id and name; the hosts its requests may reach (https only: Shiori Desktop's main process
// refuses any other, desktop/source-fetch.js); its lists and whether it searches; whether it has a sign-in;
// its pace (browse.js's gate: page loads one at a time `interval` ms apart plus up to `jitter`, `images`
// pictures at once); and its module, loaded only when first used. Imports nothing: the desktop's main
// process reads it for the hosts, where there is no page to run a module in.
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
];
