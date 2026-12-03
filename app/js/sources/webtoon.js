// webtoon.js — WEBTOON's English originals, free episodes (README.md: the module interface). Its
// popularity ranking, a genre's originals most read first (the registry's `genre` filter: the genre's page, by its id
// as the site's addresses have it) and its search from the site's pages; a series' title, cover, authors and genre
// from its page, its
// episodes from the list the mobile site reads; an episode's pictures from its viewer. The image host
// serves only requests with the site as the Referer. A ref is the address of a series' page or of an
// episode's viewer; a page value or a cover the picture's address.
const SITE = 'https://www.webtoons.com/';
const EPISODES = (title) => `https://m.webtoons.com/api/v1/webtoon/${encodeURIComponent(title)}/episodes?pageSize=99999`;
const PICTURE = { image: true, headers: { referer: SITE } };
const ICON = 'https://webtoons-static.pstatic.net/image/favicon/favicon.ico';   // the site's icon (its root has none)

export default function open({ fetch, html }) {
  const page = async (url) => html((await fetch(url)).text);
  const meta = (doc, property) => doc.querySelector(`meta[property="${property}"]`)?.getAttribute('content') || null;

  // The series cards of a ranking's or a search's page; the details a card shows: its genre (the ranking's) as a tag,
  // its authors (a search's, ' / ' between them) as artists.
  const cards = (doc) => [...doc.querySelectorAll('ul.webtoon_list > li > a')].flatMap((a) => {
    const href = a.getAttribute('href') || '';
    const title = a.querySelector('strong.title')?.textContent.trim();
    if (!href.includes('list?title_no=') || !title) return [];
    const genre = a.querySelector('.genre')?.textContent.trim();
    const authors = (a.querySelector('.author')?.textContent || '').split(' / ').map((n) => n.trim()).filter(Boolean);
    const tags = [...authors.map((name) => ({ type: 'artist', name })), ...(genre ? [{ type: 'tag', name: genre }] : [])];
    return [{ ref: new URL(href, SITE).href, title, cover: a.querySelector('img')?.getAttribute('src') || null, ...(tags.length ? { details: { tags } } : {}) }];
  });

  return {
    // Its one list, 'popular': the ranking, one page; with a genre chosen, that genre's page, most read first.
    async list(kind, next, how) {
      const genre = how?.filters?.genre;
      const items = cards(await page(new URL(genre ? `en/genres/${encodeURIComponent(genre)}?sortOrder=MANA` : 'en/ranking/popular', SITE).href));
      if (!items.length) throw new Error(genre ? `the genre ${genre} shows no series` : 'the ranking shows no series');
      return { items, next: null };
    },

    async search(query, next) {
      const at = Number(next) || 1;
      const url = new URL('en/search/originals', SITE);
      url.searchParams.set('keyword', query);
      url.searchParams.set('page', String(at));
      const { text } = await fetch(url.href);
      // The results link the pages after this one.
      return { items: cards(html(text)), next: text.includes(`page=${at + 1}"`) ? String(at + 1) : null };
    },

    async item(ref) {
      const title = new URL(ref).searchParams.get('title_no');
      if (!title) throw Object.assign(new Error(`${ref} is not a series' page`), { code: 'not-found' });
      const doc = await page(ref);
      const name = meta(doc, 'og:title');
      if (!name) throw new Error("the series' page has no title");
      // Its authors (as its page's meta names them, ' / ' or ', ' between them) as artists, its genre (its header's) a tag.
      const authors = (meta(doc, 'com-linewebtoon:webtoon:author') || '').split(/\s*[/,]\s*/).filter(Boolean);
      const genre = doc.querySelector('.detail_header h2.genre')?.textContent.trim();
      const tags = [...authors.map((name) => ({ type: 'artist', name })), ...(genre ? [{ type: 'tag', name: genre }] : [])];
      const { result } = JSON.parse((await fetch(EPISODES(title))).text);
      // The list holds the episodes anyone may read.
      const chapters = result.episodeList.map((e) => ({ ref: new URL(e.viewerLink, SITE).href, title: e.episodeTitle.trim(), locked: false }));
      return { title: name, cover: meta(doc, 'og:image'), direction: 'vertical', ...(tags.length ? { details: { tags } } : {}), chapters };
    },

    async pages(ref) {
      const doc = await page(ref);
      // Each picture as it was put up: the viewer asks for a recompressed copy (`type=q90`).
      const values = [...doc.querySelectorAll('#_imageList img._images')].flatMap((img) => {
        const address = img.getAttribute('data-url');
        if (!address) return [];
        const url = new URL(address);
        url.searchParams.delete('type');
        return [url.href];
      });
      if (!values.length) throw new Error("the episode's viewer shows no pictures");
      return values;
    },

    // A series' or an episode's own page: its ref is that address.
    link: (ref) => ref,

    // A series' page, or one of its episodes' viewers, on the site or its mobile site: the series' page. (An English
    // original's: a page of another language or of its creators' section is no item of this source's.)
    reads(address) {
      const url = new URL(address), title = url.searchParams.get('title_no') ?? '';
      const path = url.pathname.split('/').filter(Boolean);   // en, the genre, the series, then `list` or an episode and `viewer`
      if (!['www.webtoons.com', 'm.webtoons.com'].includes(url.hostname) || !/^\d+$/.test(title) || path[0] !== 'en' || path[1] === 'canvas') return null;
      if (!(path.length === 4 && path[3] === 'list') && !(path.length === 5 && path[4] === 'viewer')) return null;
      return `${SITE}${path.slice(0, 3).join('/')}/list?title_no=${title}`;
    },

    page: (value) => fetch(value, PICTURE),
    cover: (value) => fetch(value, PICTURE),
    icon: () => fetch(ICON, PICTURE),
  };
}
