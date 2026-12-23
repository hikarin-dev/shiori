// sites.js — the runtime source-site map + helper availability, shared by every page.
// The app is site-agnostic: what sites exist, whether they support downloads, and how their
// gallery links look is runtime knowledge handed over by an external helper (EXT_SITES);
// nothing here is hard-coded. Without a helper the app still links to whatever exact
// sourceUrl a gallery carries and simply never offers downloads. A gallery of one of the app's own
// sources (browse.js builtIn) is the app's alone: its name is the source's, it downloads where this
// window can fetch for it, and it links only to the sourceUrl it was made with. A gallery of a source installed in
// Shiori Desktop downloads wherever the desktop app answers for its sources (browse.js installedNames).
//
// Availability, and what is installed, is seeded from the last confirmed probe (the localStorage warm start) so the
// very first render already shows the right download/upload affordances — without this every
// load flickered upload→download once the bridge (injected at document_idle, so always after
// first paint) finally answered. Do not regress this (ARCHITECTURE.md §5).

import { request as extRequest, available as probeAvailable, onReady } from './ext-bridge.js';
import { builtIn, installedNames, shortId, watch as watchBrowse } from './browse.js';

let _siteMap = {};
let _installed = {};           // the sources installed in Shiori Desktop, { id: name }
let _watching = false;
let _available = false;
let _sitesRefreshed = false;   // EXT_SITES re-fetched once per page life, and as the helper says it is ready again
const _loadAt = Date.now();
const _subs = new Set();

try {
  const s = JSON.parse(localStorage.getItem('shiori-ext-status') || 'null');
  if (s) { _available = !!s.available; _siteMap = s.sites || {}; _installed = s.installed || {}; }
} catch {}

export const siteMap = () => _siteMap;
export const helperAvailable = () => _available;
export const siteName = (source) => builtIn(source)?.name || _installed[source] || (_siteMap[source]?.name) || source || '';

// The id a gallery is shown by, wherever the app shows one (a card's, a chapter's row, a job's line): its source's own
// for it, a built-in source's the short one (browse.js shortId: never a whole address); with none, the library's.
export const galleryShownId = (g) => (g?.sourceId ? shortId(g.source, g.sourceId) : String(g?.id ?? ''));

// Whether the app itself downloads the galleries of `source`, through no helper: a built-in or an installed one's.
export const ownDownloads = (source) => !!builtIn(source) || Object.hasOwn(_installed, source ?? '');

// Downloading (and source-site metadata) needs the helper — a built-in source's, a window that can
// fetch for it; an installed one's, the desktop app. When neither is there, the download action is not offered at all — the button falls
// back to its upload/replace role, exactly like a gallery from a non-downloadable source.
export const canDownload = (g) => {
  const own = builtIn(g?.source);
  return own ? own.reachable : ownDownloads(g?.source) || _siteMap[g?.source]?.canDownload === true && _available;
};

// The visit link for a gallery: the exact URL it was registered with, or the site's link
// template (runtime data) filled with its source id — never a helper's for a built-in source. `displayId` overrides the id used in the
// template (the reader shows chapters under their own source ids).
export function galleryLink(g, page = 1, displayId = null) {
  if (g?.sourceUrl) return g.sourceUrl;
  const t = g?.source != null && !builtIn(g.source) && _siteMap[g.source]?.galleryUrl;
  const id = displayId ?? (g?.sourceId || g?.id);
  return (t && id) ? String(t).replace('{id}', id).replace('{page}', page) : '';
}

// Subscribe to availability/site-map changes (fires only on a real change). Returns unsubscribe.
export function onSitesChanged(cb) { _subs.add(cb); return () => _subs.delete(cb); }

function changed() {
  try { localStorage.setItem('shiori-ext-status', JSON.stringify({ available: _available, sites: _siteMap, installed: _installed })); } catch {}
  for (const cb of [..._subs]) { try { cb({ available: _available, sites: _siteMap }); } catch {} }
}

// What is installed as last heard; true when it changed. (Nothing heard yet: what was known stands.)
function updateInstalled() {
  const now = installedNames();
  if (!now || JSON.stringify(now) === JSON.stringify(_installed)) return false;
  _installed = now;
  changed();
  return true;
}

// Probe the bridge and refresh the site map (once per page life). An early failed probe is
// inconclusive: the bridge injects at document_idle, so right after load "no answer" usually
// means "not ready yet", not "not installed" — keep the cached optimistic state until a probe
// past the grace window confirms it's really gone. Returns true when state actually changed.
export async function updateSitesStatus() {
  if (!_watching) {
    _watching = true;
    watchBrowse(updateInstalled);
    updateInstalled();
    // (The helper answers anew, what it can download changed: its sites asked for again.)
    onReady(() => { _sitesRefreshed = false; updateSitesStatus().catch(() => {}); });
  }
  const ok = await probeAvailable();
  if (!ok && _available && Date.now() - _loadAt < 6000) return false;
  let sitesChanged = false;
  if (ok && !_sitesRefreshed) {
    const r = await extRequest({ type: 'EXT_SITES' });
    if (r && r.sites) {
      _sitesRefreshed = true;
      sitesChanged = JSON.stringify(r.sites) !== JSON.stringify(_siteMap);
      _siteMap = r.sites;
    }
  }
  if (ok === _available && !sitesChanged) return false;
  _available = ok;
  document.body?.classList.toggle('helper-offline', !ok);
  changed();
  return true;
}
