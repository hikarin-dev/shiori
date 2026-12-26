// packages.ts — published packages read as a host runs them: from an index laid out as the release job writes it
// (host.md, The index), `index.json`, then each package's files under `packages/<id>/<version>/`. Each file is checked
// against the index's SHA-256 before it's used (H7). A package written for another major of the spec, or a later minor
// than this code reads, isn't run (H8). One whose `needs` the host can't give is listed as unavailable, with the
// reason, and never run in part (H6). A package whose site pages run a function has its `page.js` too, and one that reads
// its site's own pages its `capture.js`, read and checked the same way. What differs by host (Host) is given: where the
// files are, what it gives a source, and the sign-ins it hasn't.
import { ID, manifestFaults, needsOf, publishedFaults } from './manifest.ts';
import { SPEC, type Manifest, type Published } from './types.ts';
import { versionIn } from './version.ts';

/** Where packages are kept: a file by its path, or null where there is none. */
export interface Files { read(path: string): Promise<Uint8Array | null> }
export interface Host {
  /** Its name, for what it says of a package. */
  name: string;
  /** What it gives beyond requests (`needs`): site pages that ask for a source, or earn it a token or a pass. */
  gives: readonly string[];
  /** What it asks of every source, whatever the source says of itself: a need, as a source's own are. */
  asks?: readonly string[];
  /** What it doesn't give yet and has the person let it, as they install a source: a source that needs it can be installed. */
  grants?: readonly string[];
  /** Why it can't give a need it knows. */
  lacks: Record<string, string>;
  /** Why a source with a sign-in runs signed out in it, or null where it signs in. */
  signedOut(m: Manifest): string | null;
}

/** Why a source can't run here, or what of it this host can't give: a word to tell it by, and a sentence. */
export interface Reason { why: string; says: string }

export interface Installed {
  id: string;
  /** Its published version. Null for a working folder's package, which has none. */
  version: string | null;
  name: string;
  /** Its manifest, where it was read and fits. */
  manifest?: Manifest;
  /** Its `source.js` as checked, where it can run. */
  script?: string;
  /** Its `page.js` as checked, where it can run and a site page of it runs a function (site-pages.ts). */
  page?: string;
  /** Its `capture.js` as checked, where it can run and reads its site's own pages. */
  capture?: string;
  /** In no index: a working folder's. */
  unreleased?: true;
  /** Why it can't run here. Empty: it can. */
  unavailable: Reason[];
  /** What it offers that this host can't give yet, and it runs without. */
  without: Reason[];
}

const FILE = /^[a-z0-9][a-z0-9_-]*\.[a-z]+$/i;
const [MAJOR, MINOR] = SPEC.split('.').map(Number);

/** The sources the index in `files` lists, as `host` can run them. */
export async function readIndex(files: Files, host: Host): Promise<Installed[]> {
  const text = await files.read('index.json');
  let index: { format?: unknown; packages?: unknown };
  try { if (!text) throw new Error('it isn\'t there'); index = JSON.parse(words(text)); } catch (e) {
    console.warn('[shiori] the sources\' index can\'t be read:', (e as Error).message);
    return [];
  }
  if (index?.format !== 1 || !Array.isArray(index.packages)) { console.warn('[shiori] the sources\' index is of no format this reads'); return []; }
  const out: Installed[] = [];
  for (const entry of index.packages as Record<string, unknown>[]) {
    if (typeof entry?.id !== 'string' || !ID.test(entry.id)) { console.warn('[shiori] the sources\' index lists a package with no id'); continue; }
    out.push(await fromEntry(files, entry, host));
  }
  return out;
}
const words = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const sha256 = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function fromEntry(from: Files, entry: Record<string, unknown>, host: Host): Promise<Installed> {
  const id = entry.id as string;
  const version = versionIn(entry.version);
  const listed = (unavailable: Reason[]): Installed => ({ id, version, name: typeof entry.name === 'string' ? entry.name : id, unavailable, without: [] });
  const files = entry.files as Record<string, unknown> | undefined;
  if (!version || entry.path !== `packages/${id}/${version}/` || typeof files !== 'object' || files === null
    || !('manifest.json' in files) || !('source.js' in files)) return listed([{ why: 'index', says: 'its entry in the index isn\'t one this reads' }]);
  const spec = specReason(entry.spec, host);
  if (spec) return listed([spec]);

  // Every file the index names, checked whole before anything of it is used (H7).
  const read: Record<string, Uint8Array> = {};
  for (const [name, hash] of Object.entries(files)) {
    if (!FILE.test(name) || typeof hash !== 'string') return listed([{ why: 'index', says: `its entry names "${name}", which isn't a file of a package` }]);
    const file = await from.read(`${entry.path}${name}`);
    if (!file) return listed([{ why: 'files', says: `${name} is missing` }]);
    read[name] = file;
    if (await sha256(file) !== hash.toLowerCase()) return listed([{ why: 'files', says: `${name} isn't the file the index names` }]);
  }
  const found = fromFiles({ manifest: read['manifest.json']!, script: read['source.js']!, page: read['page.js'], capture: read['capture.js'] }, publishedFaults, host);
  if ('fault' in found) return listed([found.fault]);
  const m = found.manifest as Published;
  const hosts = m.hosts.map((h) => (typeof h === 'string' ? h : h.host));
  if (m.id !== id || versionIn(m.version) !== version || m.spec !== entry.spec || JSON.stringify(hosts) !== JSON.stringify(entry.hosts)) {
    return listed([{ why: 'index', says: 'its manifest says another id, version, spec or hosts than its entry in the index' }]);
  }
  return { ...ruled(found, entry.needs, host), version };
}

/** A package in no index, by its files as its author's tools built them. `gives`: what it may need beyond what `host` gives. */
export function readWorking(parts: Parts, host: Host, gives: string[] = []): Omit<Installed, 'unreleased'> | { fault: Reason } {
  const found = fromFiles(parts, manifestFaults, host);
  return 'fault' in found ? found : ruled(found, undefined, host, gives);
}

/**
 * Whether an index's entry already says its package can't run in `host`: `update` where a newer one may run it (a spec or
 * a need this one doesn't know), `here` for a need it knows it doesn't give.
 */
export function cantRun(entry: { spec?: unknown; needs?: unknown }, host: Host): false | 'update' | 'here' {
  const lacking = [...(host.asks ?? []), ...(Array.isArray(entry.needs) ? entry.needs.map(String) : [])].filter((need) => !host.gives.includes(need) && !host.grants?.includes(need));
  if (specReason(entry.spec, host) || lacking.some((need) => !(need in host.lacks))) return 'update';
  return lacking.length ? 'here' : false;
}

/** Whether the person is to let `host` have something its package needs before it is installed (Host `grants`). */
export const asksFirst = (entry: { needs?: unknown }, host: Host): boolean =>
  [...(host.asks ?? []), ...(Array.isArray(entry.needs) ? entry.needs.map(String) : [])].some((need) => !host.gives.includes(need) && !!host.grants?.includes(need));

interface Parts { manifest: Uint8Array; script: Uint8Array; page?: Uint8Array | undefined; capture?: Uint8Array | undefined }
interface Found { manifest: Manifest; script: string; page?: string; capture?: string }

// A manifest and its scripts, read: the manifest held to `faultsOf` (a published one's check, or its author's), and
// the page script there where a site page runs a function.
function fromFiles({ manifest, script, page, capture }: Parts, faultsOf: typeof manifestFaults, host: Host): Found | { fault: Reason } {
  let value: Record<string, unknown>;
  try { value = JSON.parse(words(manifest)); } catch { return { fault: { why: 'manifest', says: 'its manifest isn\'t JSON' } }; }
  const spec = specReason(value?.spec, host);
  if (spec) return { fault: spec };
  const faults = faultsOf(value);
  if (faults.length) return { fault: { why: 'manifest', says: `its manifest doesn't fit: ${faults.slice(0, 3).map((f) => `${f.at} ${f.says}`).join('; ')}` } };
  const m = value as unknown as Manifest;
  const runs = !!m.pages?.some((p) => p.run);
  if (runs && !page) return { fault: { why: 'files', says: 'page.js is missing, and its site pages run it' } };
  return { manifest: m, script: words(script), ...(runs ? { page: words(page!) } : {}), ...(capture ? { capture: words(capture) } : {}) };
}

// What it can't do here (H6), and what it runs without.
function ruled({ manifest, script, page, capture }: Found, indexNeeds: unknown, host: Host, gives: string[] = []): Installed {
  const declared = [(manifest as Partial<Published>).needs, indexNeeds].flatMap((needs) => (Array.isArray(needs) ? needs.map(String) : []));
  const needs = [...new Set([...(host.asks ?? []), ...needsOf(manifest), ...declared])].filter((need) => !host.gives.includes(need) && !gives.includes(need));
  const unavailable = needs.map((need) => ({ why: need in host.lacks ? need : 'needs', says: host.lacks[need] ?? `it needs "${need}", which this ${host.name} doesn't know: it needs an update` }));
  const signedOut = manifest.auth ? host.signedOut(manifest) : null;
  return {
    id: manifest.id, version: null, name: manifest.name, manifest,
    ...(unavailable.length ? {} : { script, ...(page !== undefined ? { page } : {}), ...(capture !== undefined ? { capture } : {}) }),
    unavailable, without: signedOut === null ? [] : [{ why: 'sign-in', says: signedOut }],
  };
}

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/**
 * The sign-in a source offers in Shiori Desktop (requests.md, Accounts): its site's own sign-in page, opened in Shiori Desktop's
 * window (source-sign-in.js), the domains whose cookies signing out clears, and, where the manifest names them, the
 * names of the cookies that carry the sign-in (`holds`, sessions.ts). Only a sign-in of the kind `window`, and only
 * where each of those domains is a name one of its declared hosts lies in or under: signing out never clears another
 * site's cookies. Null where there is none.
 */
export function windowSignIn(m: Manifest): { page: string; cookies: string[]; holds?: string[] } | null {
  const auth = m.auth;
  if (auth?.kind !== 'window' || typeof auth.page !== 'string' || !ownDomains(m)) return null;
  return { page: auth.page, cookies: [...auth.cookies!], ...(auth.holds?.length ? { holds: [...auth.holds] } : {}) };
}

/**
 * A sign-in by the site's cookies (requests.md, Accounts), for a site whose own sign-in page can't be passed in that
 * window: the names of the cookies (`asks`), and the domains each is kept for and signing out clears, held to the same
 * rule as a window's (each name is a cookie's, as the manifest's check has it). They come from a browser's window
 * opened for it at `page`, where the manifest names one (browser-sign-in.ts), or the person pastes them, copied from
 * the site in their own browser. Null where there is none.
 */
export function pastedSignIn(m: Manifest): { asks: string[]; cookies: string[]; page?: string; home?: string } | null {
  const auth = m.auth;
  if (auth?.kind !== 'cookies' || !Array.isArray(auth.asks) || !auth.asks.length || !ownDomains(m)) return null;
  return { asks: [...auth.asks], cookies: [...auth.cookies!], ...(auth.page ? { page: auth.page, home: m.home } : {}) };
}

// Whether the sign-in names domains, each one a name one of the source's declared hosts lies in or under.
function ownDomains(m: Manifest): boolean {
  const domains = m.auth?.cookies;
  if (!Array.isArray(domains) || !domains.length) return false;
  const hosts = m.hosts.map((h) => {
    const host = (typeof h === 'string' ? h : h.host).replace(/:.*$/, '');
    const labels = host.replace(/^\*\./, '').split('.');
    const starred = labels.findLastIndex((label) => label.includes('*'));
    return { fixed: labels.slice(starred + 1).join('.'), wild: host.startsWith('*.') || starred >= 0 };
  });
  const ofSource = (d: string) => hosts.some(({ fixed, wild }) => fixed === d || fixed.endsWith(`.${d}`) || (wild && d.endsWith(`.${fixed}`)));
  return domains.every((d) => typeof d === 'string' && DOMAIN.test(d) && ofSource(d));
}

function specReason(spec: unknown, host: Host): Reason | null {
  const m = typeof spec === 'string' ? /^(\d+)\.(\d+)$/.exec(spec) : null;
  if (!m) return { why: 'spec', says: 'it says no spec it was written against' };
  if (Number(m[1]) !== MAJOR || Number(m[2]) > MINOR!) return { why: 'spec', says: `it's written for spec ${spec}, and this ${host.name} reads ${SPEC}: it needs an update of ${host.name}` };
  return null;
}
