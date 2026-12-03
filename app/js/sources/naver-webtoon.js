// naver-webtoon.js — Naver Webtoon's serials, free episodes (README.md: the module interface), through the API
// its own pages read: the day's serials by popularity, its search, a series' title, cover, details (its authors, its
// genres and tags) and episodes; an
// episode's pictures from its viewer; whether anyone is signed in. The image host serves only requests with the site as the Referer. A ref is
// the address of a series' episode list or of an episode's viewer; a page value or a cover the picture's address.
const SITE = 'https://comic.naver.com/';
const API = (path, query) => `${SITE}api/${path}?${new URLSearchParams(query)}`;
const SERIES = (id) => `${SITE}webtoon/list?titleId=${id}`;
const EPISODE = (id, no) => `${SITE}webtoon/detail?titleId=${id}&no=${no}`;
const PICTURE = { image: true, headers: { referer: SITE } };
const ICON = 'https://shared-comic.pstatic.net/favicon/favicon_96x96.ico';   // the icon its pages link

// A series as the API lists it; its authors (' / ' between them), where the answer names them, as artists.
const card = (t) => {
  const artists = String(t.author ?? t.displayAuthor ?? '').split(' / ').map((name) => name.trim()).filter(Boolean);
  return { ref: SERIES(t.titleId), title: t.titleName, cover: t.thumbnailUrl || null,
    ...(artists.length ? { details: { tags: artists.map((name) => ({ type: 'artist', name })) } } : {}) };
};
// The weekdays as the registry's `weekday` filter names them, and as the API does.
const DAYS = { mon: 'MONDAY', tue: 'TUESDAY', wed: 'WEDNESDAY', thu: 'THURSDAY', fri: 'FRIDAY', sat: 'SATURDAY', sun: 'SUNDAY' };
// The part after `info`'s, while there is one.
const after = (info) => (info.page < info.totalPages ? String(info.page + 1) : null);

export default function open({ fetch, html }) {
  const api = async (path, query) => JSON.parse((await fetch(API(path, query))).text);
  const titleOf = (ref) => {
    const id = URL.canParse(ref) ? new URL(ref).searchParams.get('titleId') : null;
    if (!id) throw Object.assign(new Error(`${ref} is not a series' page`), { code: 'not-found' });
    return id;
  };

  return {
    // Its one list, 'popular': the serials of the day (the site's own, in Korea), most read first, as its front
    // shows them; with weekdays chosen, those days' instead, a day after another (a serial of several, once). The
    // answer holds every day's.
    async list(kind, next, how) {
      const { titleListMap, dayOfWeek } = await api('webtoon/titlelist/weekday', { order: 'user' });
      const days = how?.filters?.weekday?.map((d) => DAYS[d]).filter(Boolean) ?? [];
      const items = new Map();
      for (const day of days.length ? days : [dayOfWeek]) {
        if (!Array.isArray(titleListMap?.[day])) throw new Error(`the weekday list has no ${day}`);
        for (const t of titleListMap[day]) if (!items.has(t.titleId)) items.set(t.titleId, card(t));
      }
      return { items: [...items.values()], next: null };
    },

    async search(query, next) {
      const { searchList, pageInfo } = await api('search/webtoon', { keyword: query, page: String(Number(next) || 1) });
      return { items: searchList.map(card), next: after(pageInfo) };
    },

    // An adult series is refused to a visitor no one signed in as (the engine's `sign-in`).
    async item(ref) {
      const id = titleOf(ref);
      const info = await api('article/list/info', { titleId: id });
      if (!info.titleName) throw new Error("the series' info has no title");
      // Twenty episodes a part, the first first; a paid one (`charge`) is one the person can't read free. The newest,
      // paid ahead of their free date, come apart from them (`chargeFolderArticleList`), after the last.
      const chapters = [], ahead = new Map();
      const episode = (a, locked) => ({ ref: EPISODE(id, a.no), title: a.subtitle, locked });
      for (let page = '1'; page;) {
        const { articleList, chargeFolderArticleList, pageInfo } = await api('article/list', { titleId: id, page, sort: 'ASC' });
        chapters.push(...articleList.map((a) => episode(a, !!a.charge)));
        for (const a of chargeFolderArticleList || []) ahead.set(a.no, episode(a, true));
        page = after(pageInfo);
      }
      chapters.push(...[...ahead.values()].filter((c) => !chapters.some((d) => d.ref === c.ref)));
      // Its authors (`communityArtists`) as artists; its genres and the site's tags for it (`curationTagList`) as tags.
      const tags = [...(info.communityArtists || []).map((a) => a.name).filter(Boolean).map((name) => ({ type: 'artist', name })),
        ...(info.curationTagList || []).map((t) => t.tagName).filter(Boolean).map((name) => ({ type: 'tag', name }))];
      return { title: info.titleName, cover: info.thumbnailUrl || null, ...(tags.length ? { details: { tags } } : {}), direction: 'vertical', chapters };
    },

    async pages(ref) {
      const doc = html((await fetch(ref)).text);
      // The viewer's first picture is the age rating, which isn't the episode's.
      const values = [...doc.querySelectorAll('#sectionContWide img[id^="content_image_"]')].map((img) => img.getAttribute('src')).filter(Boolean);
      if (!values.length) throw new Error("the episode's viewer shows no pictures");
      return values;
    },

    // A series' episode list or an episode's viewer: its ref is that address.
    link: (ref) => ref,

    // A series' episode list, or one of its episodes' viewers, on the site or its mobile site: the series' list.
    reads(address) {
      const url = new URL(address), id = url.searchParams.get('titleId') ?? '';
      const ours = ['comic.naver.com', 'm.comic.naver.com'].includes(url.hostname) && ['/webtoon/list', '/webtoon/detail'].includes(url.pathname);
      return ours && /^\d+$/.test(id) ? SERIES(id) : null;
    },

    // Who is signed in, as the site's own pages ask it: whether anyone is (`login`, or `naverLogin`, Naver's own); it
    // names no one.
    async account() {
      const { login, naverLogin } = JSON.parse((await fetch(`${SITE}api/login/status`)).text);
      if (typeof login !== 'boolean') throw new Error('the sign-in status says no `login`');
      return login || naverLogin === true ? { name: '' } : null;
    },

    page: (value) => fetch(value, PICTURE),
    cover: (value) => fetch(value, PICTURE),
    icon: () => fetch(ICON, PICTURE),
  };
}
