# Built-in sources

The app's own sources for the Browse page. This folder is the only place in the app where a source
site may be named or its pages, addresses and formats known (`AGENTS.md`). Everything else reaches a
source through `app/js/browse.js`, which knows none of them.

## The registry

`registry.js` lists every built-in source as data and imports nothing (Shiori Desktop's main process
reads it):

| Field | What it is |
|---|---|
| `id`, `name` | Its key, and the name the page shows: in Latin letters, readable in every language. |
| `names` | Its name in the languages that write it otherwise (`{ ja: '…' }`, by the app's language codes): shown in place of `name` while the app is in that language (`browse.js`). |
| `hosts` | Every host its requests reach. Only these, over https, are fetched for it (`desktop/source-fetch.js`); a redirect elsewhere is refused. |
| `lists`, `search` | The lists it has and whether it searches. A list is a kind the page has a word for (`'popular'`, `'latest'`, `'ongoing'`), or `{ id, name }`, one the source names itself (a site's own sort), shown by that name as given; `list(kind)` is asked by the kind or the `id`. The front shows a source's lists in one row, the first chosen until the person picks another. |
| `filters`, `sorts` | Its filters, each of its search or of some of its lists (`on`), and its search's orders: where the site serves the filtered answer in the same one request, or the answer it already fetches carries what filters it (below, **Filters and orders**). None: no control. |
| `tags` | The kinds of tag its search takes, in the library's types (`tag`, `artist`, `group`, `parody`, `character`, `tag:female`, `tag:male`, `language`): where the site's search finds by tag in its one request (below, **Tags in the search**). None: its search takes words alone. |
| `signIn` | `{ page, cookies }` for a site with accounts, none for one without: `page` the site's own sign-in page, opened in a window of Shiori Desktop on the session its requests use (`desktop/source-sign-in.js`), `cookies` the domains whose cookies signing out removes. The engine's `sources()` says only whether there is one. |
| `pace` | `{ interval, jitter, images }`: page loads one at a time, `interval` ms apart plus up to `jitter`; `images` pictures at once. From the source's published limits, else what established readers use; say which beside the numbers. |
| `shortId` | `(ref) => string`: the short id shown for one of its items or chapters wherever an id is shown (a card's id line, an overview row, Tasks), in place of its ref: the site's own id for it (a series' number, an episode's id), read from the ref alone, no request. Letters, digits, `-` and `_`, 24 at most; never an address. The ref itself stays what the library keeps (`sourceId`), by which a source's gallery is found. |
| `load` | `() => import('./x.js')`, its module, loaded only when first used. |
| `site` | For a module that serves several sites (a family on one platform): what differs between them, as plain data, handed to the module as it is opened. Each site is its own entry. |

## A source's module

```
export default function open({ fetch, html, picture }, site) → {
  list(kind, next, how?) → { items: [{ ref, title, cover, details? }], next }   (next: a cursor of its own, or null; how: { filters }, the list's own the person chose)
  search(query, next, how?) → { items, next }   (how: { filters?, sort?, tags? }, where the person chose some)
  item(ref)           → { ref?, title, cover, tags?, details?, direction?, chapters: [{ ref, title, locked }] }
                        or, a single work, { ref?, title, cover, tags?, details?, direction?, length?, thumbs? }
  thumbs(ref, next)   → { items: [{ page, picture }], next }   a single work's page thumbnails, a part at a time (optional)
  pages(ref)          → [value…]   (one per page)
  page(value)         → { bytes, type }
  cover(value)        → { bytes, type }
  icon()              → { bytes, type }   the site's own icon (optional)
  link(ref)           → the address of the item's or chapter's own page at the source   (optional)
  reads(address)      → the ref of the item whose page `address` is, or null   (optional)
  account()           → { name } of who is signed in, or null   (only with `signIn`; optional)
}
```

`list` and `search` are needed only as the registry says. `direction` is `'rtl'`, `'ltr'` or `'vertical'`.

**Details.** An item of a list or a search may carry `details: { numPages?, numChapters?, tags? }`, in the library's own
terms: its page count, a series' chapter count, and tags `{ type, name }` of the library's types (`category`, `artist`,
`group`, `parody`, `character`, `language`, `tag`, `tag:female`, `tag:male`, `rating`). Only what the list's or the search's own answer already carries:
never a request more for them. The page shows them on a grid alone (a list's, or a search's of one source) (its cards as the library's: the page count,
or the chapter count in its place in the library's words for a series ("123 chapters"), the language's flag, the
category, the artists and tags), never on the front's rows; a card with none is a plain card. A grid card's Download
reads them too: a series' chapter count has its question asked at once, its choices filled in as the item is read; a
page count and no chapter count, a single work downloaded once read; neither, a question asked at once with a spinner
until the item is read.
A helper's source is told when the page shows them (browse-helper.js), and may spend requests more on them, so its
cards never wait for them: the page asks its part without them first and shows the cards, then asks the same part told
they show and fills them in where the cards are (the engine lists such a source with `detailsApart`; the page's
`usePartDetails`). Where a card's cost a request each (`detailsApart: 'each'`), it asks for one card at a time, a few at
once, and each card fills in as its own comes. Details its plain answer already carries (what costs it nothing: a chapter count) show with the
cards, and the later ones are added to them. Their lines are held in every card meanwhile, so nothing moves when they come. A built-in source's
answer carries its details, so it is asked once.

**Filters and orders.** A source may declare, in its registry entry, filters of its search or of its lists, and the
orders its search sorts its results in: only where the site serves the filtered answer in the same single request as
the search or the list itself, or where the answer it already fetches for that list carries what it filters by (then
filtering what came back costs nothing; never a request more). A filter is `{ id, name, kind, on?, options?, default?, … }`
of one of these kinds:

| `kind` | The control | Its value | Its default |
|---|---|---|---|
| `'one'` | one of `options` (a Select) | an option's id | the first option, unless `default` names one |
| `'many'` | any of `options` (ticks): the results of those alone; none ticked, any | the options' ids, in their order | none, unless `default` lists some |
| `'toggle'` | on or off (a switch) | `true` or `false` | `false`, unless `default: true` |
| `'text'` | words (a field), in the site's own terms | the words, trimmed | `''` |
| `'number'` | a number, at least so many (`of: 'year'`: that year), between `min` and `max` | a number | none |
| `'date'` | a day | `'2025-01-31'` | none |
| `'range'` | two of `of`: `'number'`, `'year'` or `'date'` | `{ from?, to? }`, both of them counted in | none |
| `'words'` | words one by one, the library's tags suggested | the words | none |
| `'tags'` | the options of `groups` (`[{ id, name, options }]`), each to have, or with `exclude: true` to leave out | `{ in?, out?, match?, matchOut? }`: the options' ids, and how several combine (`'all'` or `'any'`) where it isn't the first of the ways `match` and `matchOut` list | none |

How it looks is the source's too: `columns`, the most options to tick on a line (four; five in groups of tags; fewer where their
words don't fit); `look`, a `'one'` as a row of buttons (`'segments'`) or, as a `'many'` may be, a box to search (`'search'`); an option's `hint`, a line
under its name; and the source's `layout`, the filters' rows by their ids, one or two in each (`[['category'], ['pages', 'stars']]`), else each
on a row of its own.

`on` says where a filter applies: `'search'` (the search) and the ids of the lists it filters (no list may be named
`search`); a filter that says none is the search's. A `name` left out, a filter's or an option's (an option a string),
is one the page has a word for: a filter's `genre`, `weekday` or `magazine`, an option's `all`, a weekday's `mon` …
`sun` (in the app's language); else the page shows the id. A site's own words (its genres, its magazines) are given
as `name`s, in the site's words. `sorts` lists the search's orders as `lists` does (a kind the page has a word for, or
`{ id, name }`), the first the one the site's search keeps by itself. The engine keeps only what it can use
(`browse.js filtersOf`, `sortsOf`, and a filter only where it can apply: its search where it searches, its own
lists). The page shows Filters beside a grid where the source has filters that apply there: while it searches, the
search's, on a list too: one chosen that isn't the list's own makes it a filtered browse, with all that is chosen (a list
with a filter the search hasn't offers its own alone); and the order while the grid is a search.
Both are in the page's address; the words changed, the search's kept; another list chosen, those that apply to it
kept; another source, all dropped. `search(query, next, how)` gets `how: { filters?, sort? }` only where the person
chose some of the search's that are not their defaults (each filter's value as the table says, `sort` one of `sorts`
but the first), and may then get an empty `query`: the site's list with those filters (a filtered browse);
`list(kind, next, how)` gets `how: { filters }` only where some of the list's own are chosen, not at their defaults.
The engine keeps each set's answer apart, as it keeps a search's. No built-in search takes a filter; the built-in
lists' filters are in the table below (`plans/browse-sources.md` tracks each source).

**Tags in the search.** The page's search box is the library's (`SearchField`): a finished filter (`artist:"ann"`) is
a block, and its list offers the kinds of tag the searches it asks take (a grid's source's `tags`; on the front and a
search, those of every source that searches) and the library's own tags of those kinds. A card's tag on a grid, of a
kind its source takes, adds itself to the box and searches, as a library card's does; an item's such tag leads to its
source's search of it. The engine (`browse.js termsOf`) takes the query's tag terms out of its words and hands them as
`how.tags: [{ type, name }]` (the library's types, the name lower-cased), the query then the words alone, to a source
whose `tags` hold every kind among them; one that doesn't take them all is not asked, and found nothing. The module
turns them into the site's own syntax (its namespaces, quoting, spaces), in the same one request. A query with no tag
term reaches the module as typed. No built-in source's search takes tags.

**An item's details.** `item(ref)` may carry `details: { numPages?, tags?, japanese?, posted? }`, the same terms
with its title in Japanese and when it was posted (seconds since 1970). The item's view shows them as the overview
shows a gallery's (its title in Japanese, the details line, the tags as a table by kind), and the gallery that Read or
Download makes of the item carries the same, so the two match. Plain `tags` (words) are shown as plain tags where there
are no details. The app parses nothing: a source that knows a tag's kind says it.

**Thumbnails.** A single work whose `item` says `thumbs: true` (and whose module has `thumbs`) shows its pages as
small thumbnails, the overview's page grid, a tile for each page from the first frame (`details.numPages` or
`length`). A chapter that says `thumbs: true` (and its `length`) opens the same under its row, by its own ref. `thumbs(ref, next)` answers a part of them, `next` its own cursor (null at the end); a `picture` is a value
`cover()` takes, or a part of one, `{ picture, x, y, w, h }` (a sheet holding several pages' thumbnails: fetched once,
each part cut out of it). The page asks for the first part once the grid is near the window and each next as its
first tile comes near, so a part should be what one request of the site gives. A tile pressed reads from its page.

**One item, one ref.** An item may be reached by several refs (a card, a search hit and a pasted address may each give
another). `item(ref)` then answers a `ref` of its own: the item's one lasting reference, whatever ref it was asked by,
and `item()` must answer when asked by that ref too, at no more requests than by another. The engine hands every item
on with its `ref` (`browse.js item`): the module's own, else the one it was asked by (a module whose refs are already one
per item gives none). Everything that identifies the item uses it: the item's view takes it as its address, in place;
a chapter read or downloaded keeps it as its series' (`seriesSourceId`), by which its library series is found and
settled. Chapters' refs are one per chapter and are never replaced. `link` of a lasting ref answers an address a
person can open, or nothing; the item's view shows it as Source (a new tab), as the overview does a gallery's, and a
grid card's source (its icon and its id together) is one link to it (a new tab), as a library card's id is. Where it
answers nothing, and in Safe Mode, it is no link.

`icon` asks for the site's own icon, one picture at an address the module knows (where the site links one from a
lasting address; never a page loaded to find it). The engine refuses one past 128 KB; an icon file (`.ico`) is a
picture as much as a PNG. The app keeps the first it gets in the library, as every source's icon is kept, and never
asks again while it has one (`src/lib/source-icons.ts`).

`link` makes no request: a gallery read from the source keeps the address as its `sourceUrl`, the link its
library card opens. A source without it has no such link.

`reads` makes no request either: given an absolute address someone pasted (the engine hands it only those), it
says whether it is a page of one of the source's items (a series', or one of its chapters') and, if so, the item's
ref, as `item(ref)` takes it and as its lists give it where it can (the item's view then settles on the item's own
`ref`, if it answers another). The page's search box opens that item's view (`browse.js reads(address)` →
`{ source, ref }`, the first module that reads it); anything no source reads is searched as text. A source whose items
can't be told from their addresses alone leaves it out.

`account` asks the site who is signed in, through the same gate (the session's cookies go with every request):
`{ name }` (`''` where the site doesn't say), or `null` for no one. The engine's `account(id)` answers `null` for a source
without `signIn` or `account`. The app asks it when a sign-in window closes, and again for the sources it keeps as signed
in when Settings shows them (`browse-accounts.js`); it never signs in itself, and the page enters nothing.

What it is handed:

- `fetch(url, { headers })` → `{ url, headers, text }`: a page, through the source's gate (one at a
  time, at its pace; the same page with the same headers asked while it is out shares its answer, nothing kept
  after). `fetch(url, { image: true, headers })` → `{ bytes, type }`: a picture, through
  its slots, typed by its bytes. Only an answer of 2xx resolves; the gate retries and fails as
  `browse.js` says. `headers` may be only `accept`, `referer` and `x-requested-with`.
- `html(text)` → a parsed `Document` (the page's `DOMParser`).
- `picture(served, arrange)` → `{ bytes, type }`: a scrambled picture put back (`app/js/picture.js`). `served` is a
  picture as `fetch` gave it; `arrange(width, height)` names the moves, each `[x, y, width, height, toX, toY]`: that
  rectangle of the served picture drawn in place of what is at (`toX`, `toY`), over the picture as served (what no move
  covers stays where it is). Decoded as served, drawn and encoded in a worker (never on the page's main thread, where a
  canvas encode waits for idle time), without loss (WebP at quality 1, `image-util.js` `LOSSLESS`, the encoding the
  app's drawn PDF pages are stored in), at the picture's own size. The grid's arithmetic is the module's own, a pure
  function with tests of its own.
- `site`: its registry entry's `site`, when it has one.

The rules:

- **No other way out.** Never the global `fetch`, no storage of any kind, no state beyond what it is
  handed: the engine owns pacing, retries and the five-minute list cache.
- **Refs, cursors and values are its own**, strings or plain JSON, opaque to everything else.
- **Pictures as served.** `page`, `cover` and `icon` hand back the bytes the source sent, never re-encoded;
  ask for the source's own full-quality file where it serves a reduced one too. A source whose pages
  are scrambled hands back the unscrambled picture encoded without loss.
- **Locked chapters** (paid, not readable by the person) are listed `locked: true` and never fetched.
- **Failures.** Throw an `Error`; one with a `code` of `not-found` or `sign-in` says so, anything
  else reaches the page as `changed` ("the source's page no longer looks as expected").

## What every source gives

A checklist for adding a source or extending one, each point with what guards it. "Required" is every source's;
"where the site has it" is owed wherever the site serves it at the cost the point names, and left out (said in the
source's row below) where it doesn't. A case is one of the source's `tests/<id>.cases.mjs`, run by
`sources.browser.mjs`; a flag is `tests/live.mjs`'s, run by hand.

| | What | Owed | Guarded by |
|---|---|---|---|
| 1 | Its registry entry: `id`, `name` (`names` where its name is written otherwise), `hosts`, `load` | required | `sources.browser.mjs` (`<id>: has cases`), `browse-engine.test.mjs` |
| 2 | Its pace, from its published limits or what established readers use, said beside the numbers | required | review; the gate's own tests (`browse-engine.test.mjs`) |
| 3 | Lists (`lists`, `list(kind, next)`): at least one, its parts by `next` | required | a `list` case; `--list` |
| 4 | Search (`search`, `search(query, next)`) | where the site has one | a `search` case; a whole run of `live.mjs` |
| 5 | Filters and orders (`filters` with `on`, `sorts`, `how`) | where the site's search or list takes them in its one request, or the list's answer already carries what they filter by | a `search` or `list` case with `how`; `--filter`; `browse-filters.browser.mjs` for the page |
| 5b | Tags in its search (`tags`, `how.tags` in the site's syntax) | where the site's search finds by tag in its one request | a `search` case with `how.tags`; `browse-tag-search.browser.mjs` for the page |
| 6 | Details on its lists' and searches' items (`details`) | where their answer already carries them | a `list` or `search` case expecting them; `--list` says what they carry |
| 7 | The item (`item`: chapters or a single work, `direction`; one lasting `ref`), and its `details` in the library's terms | required; `details` where its answer already carries them | `item` cases (by each ref it is reached by); `browse-item.browser.mjs` for the page |
| 8 | A single work's page thumbnails (`thumbs: true`, `thumbs(ref, next)`) | where the site serves them, a part a request | a `thumbs` case; `browse-item.browser.mjs` |
| 9 | Pages and pictures (`pages`, `page`, `cover`), as served; locked chapters said, never fetched | required | `pages` and `picture` cases; `--short` |
| 10 | The item's link (`link`) and a pasted address read (`reads`) | where its items have lasting addresses | `reads` cases; the item's Source button (`browse-item.browser.mjs`); a grid card's id (`browse-ids.browser.mjs`) |
| 11 | Its icon (`icon()`) | where the site links one from a lasting address | an `icon` case; `--icon`; `browse-icons.browser.mjs` |
| 12 | Sign-in (`signIn`, `account()`) | where the site has accounts | `account` cases; `--sign-in`; `browse-sign-in.browser.mjs` |
| 13 | A short id for its items and chapters (`shortId`): the site's own, never an address | required | `tests/registry.test.mjs` (every ref its cases expect); `browse-ids.browser.mjs` for the page |

What comes from the app, with nothing written for it: the source's switch and place in Settings → Browse
(`settings-browse.browser.mjs`), paging and Continuous (`browse-pages.browser.mjs`), the header's menu of sources and
the toolbar's lists (`browse-place.browser.mjs`), a search of one source (`browse-source-search.browser.mjs`), the five-minute
keeping and the errors' words (`browse-engine.test.mjs`), Read and Download (`browse-read.browser.mjs`,
`browse-download.browser.mjs`), and the grid's cards growing under the pointer (`browse-grid-expand.browser.mjs`).

Built-in sources and a helper's are separate. This folder is the app's own sources, and only these, on the owner's
word; nothing outside it names a site, and the app has no code for any helper's source: it shows those by the names
the helper gives, forwards what the person pressed and consumes what comes back (`browse-helper.js`). Each source's
status against this list, built-in or a helper's, is kept in `plans/browse-sources.md`.

## Tests

`tests/<id>.cases.mjs` holds a source's cases, over small hand-written pages in `tests/fixtures/<id>/`
that mirror the real ones with made-up content (never pages copied from the site). A family's sites share their
cases and pages (`tests/gigaviewer.family.mjs`, `tests/fixtures/gigaviewer/`, a page's `{origin}` the site's); a
scrambled page's case is a made-up picture (`tests/png.mjs`), expected back pixel for pixel.
`app/tests/browser/sources.browser.mjs` runs every source's cases, found through the registry, in
Chrome. `tests/<name>.test.mjs` are a module's own unit tests (`npm test` runs them). `tests/live.mjs` asks the
real sites once, by hand only. `tests/registry.test.mjs` holds the registry to what it owes every source (a short id
for every ref the cases expect). The `tests/` folder is not part of the built site.

## The sources

| Source | Lists | Filters (`on`) | `locked` | `reads` | Short id | Sign-in (`account`) | Checked live |
|---|---|---|---|---|---|---|---|
| WEBTOON (`webtoon.js`) | popular (the ranking) | genre (popular: the genre's page, most read first; its search takes none) | never (the episode list holds only the free ones) | a series' page or an episode's viewer (English originals) | the series' `title_no`; an episode's `title_no-episode_no` | none | 2026-12-03 (`--filter`: 2026-12-04) |
| 네이버 웹툰 (`naver-webtoon.js`) | popular (today's serials, most read first) | weekday (popular: the same answer holds every day's) | paid (`charge`), and the newest paid ahead of their free date | a series' episode list or an episode's viewer | the series' `titleId`; an episode's `titleId-no` | the site's login page (back to the comics' front); `api/login/status`, no name; cookies of `naver.com` | 2026-12-03 (sign-in page and `account`: 2026-12-03; `--filter`: 2026-12-04) |
| The GigaViewer sites (`gigaviewer.js`) | ongoing (the series list); latest (today's, where the list groups by weekday) | weekday (ongoing, where the list groups by weekday: the same answer); magazine (ongoing, where its cards name it: `site.label`) | what a visitor can't read (`can_read` false: paid, rental, or for its readers signed in) | an episode's page | the episode's id (the last part of its page's address); a series' (`series:<id>`) its own | where the site has accounts (eight of the eleven), its front page, whose header signs in; `my.json` (`logged_in`), no name; cookies of its own host | 2026-12-03, all eleven (sign-in page and `account` of the eight: 2026-12-03; `--filter`: 2026-12-04) |

An adult Naver series answers a visitor 401: it is the engine's `sign-in`; signed in, the same request answers (the
session's cookies). Naver's `charge` marks an episode paid whether or not the account bought it, so a bought episode is
still listed locked; a GigaViewer episode's `can_read` is the site's answer for whoever is signed in. WEBTOON's and Naver's series refs are one
per series already (the series' own page, in one form, from a card, a search or a pasted address): their `item` gives
no `ref`. A GigaViewer series is reached by one of its episodes, which differ (a card links mostly its first, not always;
a pasted address any): its `item` answers `series:<id>`, the id the episode's data gives its series, by which the
viewer's list is asked; asked by it, the list comes first, then its first episode's data for the title, cover and
direction. It has no page of its own: its `link` is nothing.

A series' `details`, from the answers its `item` already reads: WEBTOON's its authors (its page's meta) as artists and its
genre (its header's) as a tag; Naver's its authors (`communityArtists`) as artists and its genres and the site's tags
for it (`curationTagList`) as tags; a GigaViewer site's its authors (the episode page's header, each without its role)
as artists. None says a status the library has a term for.
