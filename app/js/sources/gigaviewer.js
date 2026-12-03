// gigaviewer.js — the sites on GigaViewer, Hatena's manga viewer, which many Japanese publishers run (README.md:
// the module interface); each site its own entry in the registry, with what differs as its `site`:
//   { root (ending in a slash), list (its series list, from the root), weekdays (whether that list groups the
//     serials by the weekday they update on, which makes its 'latest' and its 'ongoing''s `weekday` filter), label (where
//     its cards name the magazine a series runs in: that element in a card, which makes its 'ongoing''s `magazine`
//     filter), icon (the address of the site's icon) }.
// A series' cards from its series list and its search; a series' title, cover and reading direction from the data
// one of its episode's pages carries (its authors from that page's header), its episodes from the list the viewer pages through; an episode's pages from
// that data, each shuffled on a grid where the episode says so, put back as the viewer does (unshuffle); whether
// anyone is signed in, from the status the site's pages ask for (a site with accounts: its registry entry). Follows
// the viewer as read on 2026-11-23 (koharu's reading of it). A chapter's ref is the address of an episode's page; a
// series' lasting ref is `series:<id>`, the id the site's episode data gives its series (its cards, its search and a
// pasted address know a series by one of its episodes, each another, so item() asked by any answers this one); a page
// value { src, shuffled }; a cover an address.
const PER_PART = 50;          // episodes the viewer's list gives at once
const SERIES = 'series:';     // a series' lasting ref, before its id
const THUMBNAIL = '528';      // a thumbnail template's size when its picture gives none
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAYS = { sun: 'sunday', mon: 'monday', tue: 'tuesday', wed: 'wednesday', thu: 'thursday', fri: 'friday', sat: 'saturday' };   // the `weekday` filter's

// The viewer's puzzle: a page's 4 × 4 grid of cells, each a multiple of 8 pixels, transposed; what is right of and
// below the grid stays where it is. The moves that put a `width` × `height` page back, as picture() takes them.
const DIVIDE = 4, MULTIPLE = 8;
export function unshuffle(width, height) {
  const cellWidth = Math.floor(width / (DIVIDE * MULTIPLE)) * MULTIPLE;
  const cellHeight = Math.floor(height / (DIVIDE * MULTIPLE)) * MULTIPLE;
  if (!cellWidth || !cellHeight) return [];
  const moves = [];
  for (let row = 0; row < DIVIDE; row++) {
    for (let column = 0; column < DIVIDE; column++) {
      moves.push([column * cellWidth, row * cellHeight, cellWidth, cellHeight, row * cellWidth, column * cellHeight]);
    }
  }
  return moves;
}

export default function open({ fetch, html, picture }, site) {
  const page = async (url) => html((await fetch(url)).text);
  const absolute = (href) => new URL(href, site.root).href;
  // A thumbnail the image scaler serves is a reduced copy of the picture its last segment names: that picture.
  const original = (url) => {
    const named = URL.canParse(url) ? decodeURIComponent(new URL(url).pathname.split('/').pop()) : '';
    return named.startsWith('https://') ? named : url;
  };

  // What an episode's page carries: its #episode-json's product, and the authors its series' header names.
  async function episode(ref) {
    if (!URL.canParse(ref) || new URL(ref).origin !== new URL(site.root).origin || !new URL(ref).pathname.includes('/episode/')) {
      throw Object.assign(new Error(`${ref} is not an episode's page`), { code: 'not-found' });
    }
    const doc = await page(ref);
    const data = doc.querySelector('script#episode-json')?.getAttribute('data-value');
    if (!data) throw new Error(`${ref} carries no episode`);
    return { product: JSON.parse(data).readableProduct, authors: doc.querySelector('.series-header-author')?.textContent ?? '' };
  }

  // A series' episodes, part by part from the list the viewer pages through; one the person can't read (paid, or for its
  // readers signed in) locked.
  async function episodes(id) {
    const chapters = [];
    for (;;) {
      const url = new URL('api/viewer/pagination_readable_products', site.root);
      url.search = new URLSearchParams({ type: 'episode', aggregate_id: id, sort_order: 'asc', offset: String(chapters.length) });
      const part = JSON.parse((await fetch(url.href)).text);
      chapters.push(...part.map((e) => ({ ref: e.viewer_uri, title: e.title, locked: !e.purchase_info.can_read })));
      if (part.length < PER_PART) return chapters;
    }
  }

  // A card's cover: its thumbnail's lazy or plain source, past spacers and inline placeholders, else the first entry
  // of a picture's srcset (the copy a Next.js page keeps in <noscript>). A source may be a template whose {width} and
  // {height} the page's script fills; left unfilled, the image server answers with a sliver of its average colour.
  function cover(card, thumbnail) {
    const real = (src) => !!src && src.startsWith('https://') && !src.includes('spacer');
    const src = thumbnail && [thumbnail.getAttribute('data-src'), thumbnail.getAttribute('src')].find(real);
    if (src) return src.replace('{width}', thumbnail.getAttribute('width') || THUMBNAIL).replace('{height}', thumbnail.getAttribute('height') || THUMBNAIL);
    // An entry ends at the space before its density; its address may hold commas.
    const first = card.querySelector('img[srcset], source[srcset]')?.getAttribute('srcset')?.trim().split(/\s/)[0];
    return real(first) ? first : null;
  }

  // Authors as a site names them ('/' between them, each maybe after its role and a '：'), as artists; a card's, its
  // details'.
  const artists = (text) => (text || '').split('/').map((name) => name.replace(/^[^：]*：/, '').trim()).filter(Boolean)
    .map((name) => ({ type: 'artist', name }));
  const authored = (el) => {
    const tags = artists(el?.textContent);
    return tags.length ? { details: { tags } } : {};
  };

  // The magazines a card names (several, '/' between them).
  const runsIn = (card) => (site.label ? [...card.querySelectorAll(site.label)] : [])
    .flatMap((el) => el.textContent.split('/').map((m) => m.trim()).filter(Boolean));

  // The series cards of a series list: each a list item, or an element of class `series-item` or a `…-series-item`,
  // holding a link to one of its episodes, its thumbnail, and its title (in a data attribute, a heading, or the
  // thumbnail's alt text). A series listed several times (under several weekdays) is kept where it is first. With
  // magazines chosen (a site whose cards name theirs: its `label`), the cards of those alone.
  function cards(doc, magazines = []) {
    const seen = new Set(), titles = new Set(), items = [];
    for (const link of doc.querySelectorAll('a[href*="/episode/"]')) {
      let card = link.parentElement;
      while (card && card.localName !== 'li' && ![...card.classList].some((c) => c === 'series-item' || c.endsWith('-series-item'))) card = card.parentElement;
      if (!card || seen.has(card)) continue;
      seen.add(card);
      if (magazines.length && !runsIn(card).some((m) => magazines.includes(m))) continue;
      const thumbnail = card.querySelector('a[href*="/episode/"] img') || card.querySelector('img');
      const naming = '[data-series-title], [data-series-name]';
      const named = card.matches(naming) ? card : card.querySelector(naming);
      const title = (named?.getAttribute('data-series-title') ?? named?.getAttribute('data-series-name')
        ?? card.querySelector('h2, h3, h4')?.textContent.trim() ?? thumbnail?.getAttribute('alt') ?? '').trim();
      if (!title || titles.has(title)) continue;
      titles.add(title);
      items.push({ ref: absolute(link.getAttribute('href')), title, cover: cover(card, thumbnail), ...authored(card.querySelector('.author, .series-list-author')) });
    }
    return items;
  }

  // A weekday's serials, of a series list that groups them by weekday.
  const serials = (doc, day) => [...doc.querySelectorAll(`h2.series-list-date-week.${day} + ul.series-list > li.series-list-item > a`)].flatMap((a) => {
    const title = a.querySelector('.series-list-title')?.textContent.trim();
    return title ? [{ ref: absolute(a.getAttribute('href')), title, cover: a.querySelector('.series-list-thumb img')?.getAttribute('data-src') || null, ...authored(a.querySelector('.series-list-author')) }] : [];
  });

  return {
    // 'ongoing': the series list, whole; with weekdays chosen (a site whose list groups by weekday), the serials of
    // those, a day after another (a serial of several, once); with magazines chosen, theirs. 'latest' (a site whose list
    // groups by weekday): today's in Japan.
    async list(kind, next, how) {
      const doc = await page(absolute(site.list));
      const days = kind === 'latest' ? [WEEKDAYS[new Date(Date.now() + 9 * 3600_000).getUTCDay()]]
        : site.weekdays ? (how?.filters?.weekday ?? []).map((d) => DAYS[d]).filter(Boolean) : [];
      if (days.length) {
        const seen = new Set();
        const items = days.flatMap((day) => serials(doc, day)).filter((i) => !seen.has(i.ref) && seen.add(i.ref));
        if (!items.length) throw new Error(`the series list shows nothing for ${days.join(', ')}`);
        return { items, next: null };
      }
      const magazines = site.label ? how?.filters?.magazine ?? [] : [];
      const items = cards(doc, magazines);
      if (!items.length && !magazines.length) throw new Error('the series list shows no series');
      return { items, next: null };
    },

    // Each result's thumbnail links its first episode, and its picture is named after the series.
    async search(query) {
      const url = new URL('search', site.root);
      url.searchParams.set('q', query);
      const items = [...(await page(url.href)).querySelectorAll('.search-container section li a[href*="/episode/"]')].flatMap((a) => {
        const img = a.querySelector('img');
        const title = img?.getAttribute('alt');
        return title ? [{ ref: absolute(a.getAttribute('href')), title, cover: img.getAttribute('data-src') || img.getAttribute('src') || null }] : [];
      });
      return { items, next: null };
    },

    // Asked by one of its episodes: that episode's data, then its series' episodes. Asked by its lasting ref: its
    // episodes, then the first one's data (for its title, cover and direction). As many requests either way.
    async item(ref) {
      const lasting = ref.startsWith(SERIES);
      let read = lasting ? null : await episode(ref);
      const id = lasting ? ref.slice(SERIES.length) : read.product.series?.id;
      if (!/^\w+$/.test(id ?? '')) throw Object.assign(new Error(`${ref} is no series, nor a series' episode`), { code: 'not-found' });
      const chapters = await episodes(id);
      if (!read) {
        if (!chapters.length) throw Object.assign(new Error(`series ${id} lists no episode`), { code: 'not-found' });
        read = await episode(chapters[0].ref);
      }
      const { product, authors } = read, series = product.series;
      if (!series?.title) throw new Error(`series ${id}'s episode names no series`);
      const direction = product.pageStructure?.readingDirection;
      const tags = artists(authors);
      return { ref: SERIES + id, title: series.title, cover: series.thumbnailUri ? original(series.thumbnailUri) : null,
        direction: direction === 'ltr' || direction === 'vertical' ? direction : 'rtl', ...(tags.length ? { details: { tags } } : {}), chapters };
    },

    async pages(ref) {
      const { product } = await episode(ref);
      if (!product.pageStructure) throw Object.assign(new Error(`${product.title} isn't readable without signing in`), { code: 'sign-in' });
      const shuffled = product.pageStructure.choJuGiga === 'baku';
      // The episode's own pages, besides its ads and links.
      const values = product.pageStructure.pages.filter((p) => p.type === 'main' && p.src).map((p) => ({ src: p.src, shuffled }));
      if (!values.length) throw new Error(`${product.title} has no pages`);
      return values;
    },

    // An episode's own page: its ref is that address. A series has no page of its own to open.
    link: (ref) => (ref.startsWith(SERIES) ? null : ref),

    // One of the site's episodes' pages: its series, known by that episode (item() answers its lasting ref).
    reads(address) {
      const url = new URL(address), episode = url.pathname.match(/^\/episode\/(\d+)$/)?.[1];
      return url.hostname === new URL(site.root).hostname && episode ? new URL(`episode/${episode}`, site.root).href : null;
    },

    // Who is signed in, as the site's own pages ask it (my.json: `logged_in`, an empty object for a visitor); it names
    // no one.
    async account() {
      const me = JSON.parse((await fetch(new URL('my.json', site.root).href)).text);
      if (!me || typeof me !== 'object' || Array.isArray(me)) throw new Error('my.json is no object');
      return me.logged_in === true ? { name: '' } : null;
    },

    // A page shuffled on the grid put back, encoded without loss; one served whole, as served.
    async page({ src, shuffled }) {
      const served = await fetch(src, { image: true });
      return shuffled ? picture(served, unshuffle) : served;
    },
    cover: (value) => fetch(value, { image: true }),
    icon: () => fetch(site.icon, { image: true }),
  };
}
