// library-location.js — where this site keeps its library: in this browser (IndexedDB), or in the
// Shiori Desktop app, on this computer or another on the person's network (one open to other devices),
// reached over its local server with the token it gave this site when the person allowed it. Kept in localStorage, so it is known synchronously when a page
// loads (api.js picks its backend then) and shared by every page of the site, the pages a helper
// embeds included. While the desktop app can't be reached the person may continue in this browser
// alone for a while ("fallback"); what is saved then stays in this browser until it is moved. A page
// the desktop app serves at its own address (desktopHosted) has no choice: its library is the app's.
//
// On another computer, it is also known by its certificate (desktop-rtc.js), which its connecting link hands
// this site together with its addresses and a token (linkedLibrary), or its answer to a ping does.
//
// Also: finding the desktop app (it answers /api/ping on one of its ports), whether the browser lets
// this site reach it, and asking it to let this site use its library (/api/pair, which the desktop
// app confirms with the person).

const LOCATION_KEY = 'shiori:libraryLocation';
const FALLBACK_KEY = 'shiori:libraryFallback';
export const DESKTOP_PORTS = Array.from({ length: 10 }, (_, i) => 47153 + i);

function _read(key) {
  try { return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null'); } catch { return null; }
}
function _write(key, value) {
  try {
    if (value == null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {}
}

// { kind: 'desktop', url, token, certificate? } when this site uses the desktop library, else null (this browser).
export function savedLocation() {
  const loc = _read(LOCATION_KEY);
  return loc?.kind === 'desktop' && typeof loc.url === 'string' && typeof loc.token === 'string' ? loc : null;
}
export function setLocation(loc) {
  _write(LOCATION_KEY, loc ? { kind: 'desktop', url: loc.url, token: loc.token, ...(loc.certificate ? { certificate: loc.certificate } : {}) } : null);
}

// { since } while this site continues in this browser alone, else null.
export function fallback() { const f = _read(FALLBACK_KEY); return f && Number.isFinite(f.since) ? f : null; }
export function setFallback(on) { _write(FALLBACK_KEY, on ? { since: Date.now() } : null); }

// Whether this page is served by the desktop app at its own address — in the app's window, or
// opened in a browser, on this computer or (when the app is open to its network) another device.
// Such a page's library is the desktop app's, always: it never keeps one in the browser.
export function desktopHosted() {
  const loc = globalThis.location;
  return loc?.protocol === 'http:' && DESKTOP_PORTS.includes(Number(loc.port));
}

// A page the desktop app serves at its own address, handed a site's library token in its address
// (`#library=…`) by whoever embeds it there: that site's library, reached at the page's own
// address. (A helper of the site that can't reach the desktop app from the site's own pages
// reaches it this way.)
export function servedLibrary() {
  if (!desktopHosted()) return null;
  const loc = globalThis.location;
  const token = new URLSearchParams(String(loc.hash || '').slice(1)).get('library');
  return token ? { url: loc.origin, token } : null;
}

// The desktop library this page uses now: the desktop app's own window says so itself, as does a
// page it serves (servedLibrary, or any other page at its address, which the app lets in without a
// token); a site that chose the desktop library uses it unless it is continuing in this browser for
// now.
export function activeDesktop() {
  if (globalThis.shioriDesktop?.url && globalThis.shioriDesktop?.token) return { ...globalThis.shioriDesktop, own: true };
  const served = servedLibrary();
  if (served) return { ...served, own: true };
  if (desktopHosted()) return { url: globalThis.location.origin, token: '', own: true };
  const loc = savedLocation();
  return loc && !fallback() ? loc : null;
}

// Whether `url` is this computer's own, not another's on the network.
export const onThisComputer = (url) => ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);

// The desktop app's address as a person types it (`192.168.0.2:47153`, with http:// or a path or not, its port left
// out for the usual one), or null when it is none.
export function typedAddress(text) {
  try {
    const { hostname, port } = new URL(`http://${String(text).trim().replace(/^https?:\/\//i, '')}`);
    return hostname ? `http://${hostname}:${port || DESKTOP_PORTS[0]}` : null;
  } catch { return null; }
}

// The library the desktop app's connecting link names (server.js connectLink), which opened this page:
// { urls (its computer's addresses), certificate, token }, or null when none did.
export function linkedLibrary() {
  if (desktopHosted()) return null;
  const link = new URLSearchParams(String(globalThis.location?.hash || '').slice(1));
  const [, hosts, port] = /^([\d.,]+):(\d+)$/.exec(link.get('desktop') || '') || [];
  const certificate = link.get('certificate') || '', token = link.get('key') || '';
  return hosts && token && /^[\w-]{43}$/.test(certificate) ? { urls: hosts.split(',').map(host => `http://${host}:${port}`), certificate, token } : null;
}
// Where the app at `url` hands over that link itself. Only Chromium lets a page of this site ask a plain
// address anything (pingDesktop, requestPairing); in another browser, the way to one is to go there.
export const connectPage = (url) => (globalThis.navigator?.userAgentData || onThisComputer(url) ? null : `${url}/connect`);

// Whether the browser lets this site reach apps on this device, or, for a `url` on another, the
// person's network, which some browsers ask the person first: 'granted', 'prompt' (it will ask),
// 'denied', or null where the browser has no such permission.
export const localAccess = async (url) => (await _permission(url))?.state ?? null;
async function _permission(url) {
  for (const name of [url && !onThisComputer(url) ? 'local-network' : 'loopback-network', 'local-network-access']) {
    try { return await navigator.permissions.query({ name }); } catch {}
  }
  return null;
}

// The certificate a desktop app open to its network says it has, asked at `url`, or null.
export async function certificateAt(url) {
  try {
    const { certificate } = await (await fetch(`${url}/api/ping`, { signal: AbortSignal.timeout(1500), cache: 'no-store' })).json();
    return /^[\w-]{43}$/.test(certificate) ? certificate : null;
  } catch { return null; }
}

// Whether the desktop app answers at `url`. `asking`: the browser's permission, while it is asking the
// person; the answer is waited for from theirs on.
const ASK_MS = 120000;
export async function pingDesktop(url, { timeoutMs = 1500, asking = null } = {}) {
  if (!url) return false;
  const ctrl = new AbortController();
  let timer = setTimeout(() => ctrl.abort(), asking ? ASK_MS : timeoutMs);
  const answered = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), timeoutMs); };
  asking?.addEventListener('change', answered);
  try {
    const res = await fetch(`${url}/api/ping`, { signal: ctrl.signal, cache: 'no-store' });
    const body = res.ok ? await res.json() : null;
    return body?.app === 'shiori-desktop';
  } catch { return false; } finally { clearTimeout(timer); asking?.removeEventListener('change', answered); }
}

// The desktop app's address, or null when none answers: `preferred` (one that worked before, or that the
// person typed) first, then the other ports of the computer it names, this one with none. While the browser
// is asking the person whether this site may reach it, the requests wait for the answer.
export async function findDesktop({ preferred = null, timeoutMs = 1500 } = {}) {
  const permission = await _permission(preferred);
  const host = preferred && !onThisComputer(preferred) ? new URL(preferred).hostname : '127.0.0.1';
  const urls = [...new Set([preferred, ...DESKTOP_PORTS.map(p => `http://${host}:${p}`)].filter(Boolean))];
  const probe = async (url) => ((await pingDesktop(url, { timeoutMs, asking: permission?.state === 'prompt' ? permission : null })) ? url : null);
  if (preferred && await probe(preferred)) return preferred;
  const found = await Promise.all(urls.filter(u => u !== preferred).map(probe));
  return found.find(Boolean) || null;
}

// Ask the desktop app at `url` to let this site use its library. Resolves its token, or null when
// the person didn't allow it (or the app didn't answer in time).
export async function requestPairing(url, { timeoutMs = 120000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/pair`, { method: 'POST', signal: ctrl.signal, cache: 'no-store' });
    const body = res.ok ? await res.json() : null;
    return typeof body?.token === 'string' ? body.token : null;
  } catch { return null; } finally { clearTimeout(timer); }
}
