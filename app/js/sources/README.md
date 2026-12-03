# Built-in sources

The app's own sources for the Browse page. This folder is the only place in the app where a source
site may be named or its pages, addresses and formats known (`AGENTS.md`). Everything else reaches a
source through `app/js/browse.js`, which knows none of them.

## The registry

`registry.js` lists every built-in source as data and imports nothing (Shiori Desktop's main process
reads it):

| Field | What it is |
|---|---|
| `id`, `name` | Its key, and the name the page shows. |
| `hosts` | Every host its requests reach. Only these, over https, are fetched for it (`desktop/source-fetch.js`); a redirect elsewhere is refused. |
| `lists`, `search` | The lists it has (`'popular'`, `'latest'`, …) and whether it searches. |
| `signIn` | Whether it has a sign-in. |
| `pace` | `{ interval, jitter, images }`: page loads one at a time, `interval` ms apart plus up to `jitter`; `images` pictures at once. From the source's published limits, else what established readers use; say which beside the numbers. |
| `load` | `() => import('./x.js')`, its module, loaded only when first used. |

## A source's module

```
export default function open({ fetch, html }) → {
  list(kind, next)    → { items: [{ ref, title, cover }], next }   (next: a cursor of its own, or null)
  search(query, next) → { items, next }
  item(ref)           → { title, cover, tags?, direction?, chapters: [{ ref, title, locked }] }
                        or, a single work, { title, cover, tags?, direction?, pages? }
  pages(ref)          → [value…]   (one per page)
  page(value)         → { bytes, type }
  cover(value)        → { bytes, type }
  link(ref)           → the address of the item's or chapter's own page at the source   (optional)
}
```

`list` and `search` are needed only as the registry says. `direction` is `'rtl'`, `'ltr'` or `'vertical'`.
`link` makes no request: a gallery read from the source keeps the address as its `sourceUrl`, the link its
library card opens. A source without it has no such link.

What it is handed:

- `fetch(url, { headers })` → `{ url, headers, text }`: a page, through the source's gate (one at a
  time, at its pace). `fetch(url, { image: true, headers })` → `{ bytes, type }`: a picture, through
  its slots, typed by its bytes. Only an answer of 2xx resolves; the gate retries and fails as
  `browse.js` says. `headers` may be only `accept`, `referer` and `x-requested-with`.
- `html(text)` → a parsed `Document` (the page's `DOMParser`).

The rules:

- **No other way out.** Never the global `fetch`, no storage of any kind, no state beyond what it is
  handed: the engine owns pacing, retries and the five-minute list cache.
- **Refs, cursors and values are its own**, strings or plain JSON, opaque to everything else.
- **Pictures as served.** `page` and `cover` hand back the bytes the source sent, never re-encoded;
  ask for the source's own full-quality file where it serves a reduced one too. A source whose pages
  are scrambled hands back the unscrambled picture encoded without loss.
- **Locked chapters** (paid, not readable by the person) are listed `locked: true` and never fetched.
- **Failures.** Throw an `Error`; one with a `code` of `not-found` or `sign-in` says so, anything
  else reaches the page as `changed` ("the source's page no longer looks as expected").

## Tests

`tests/<id>.cases.mjs` holds a source's cases, over small hand-written pages in `tests/fixtures/<id>/`
that mirror the real ones with made-up content (never pages copied from the site).
`app/tests/browser/sources.browser.mjs` runs every source's cases, found through the registry, in
Chrome. `tests/live.mjs` asks the real sites once, by hand only. The `tests/` folder is not part of the
built site.
