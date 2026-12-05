OverlayScrollbars 2.16.0, vendored from the official `overlayscrollbars` npm package.

Upstream: https://github.com/KingSora/OverlayScrollbars/tree/v2.16.0
License: MIT (see LICENSE).

The module and source map are unmodified. The stylesheet has one selector taken out:
`[data-overlayscrollbars-viewport~=noContent]:not(#osFakeId) > :not(#osFakeId)` (the rule's other two
selectors, its `:before` and `:after`, are kept). This build of the module never sets `noContent`
(its constant is defined and not used), yet the selector made every change of a viewport's attribute,
which the module changes each time it measures, restyle everything inside that viewport: the whole
page, for the page's own scrollbar (twice per change of the library's page: half of all the styling). The app enables the
ClickScrollPlugin and supplies its own theme and arrow buttons in
app/js/scrollbar.js and src/styles/scrollbars.css. Only the experimental setting installs it.
