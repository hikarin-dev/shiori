// packages.ts — the sources installed here, read by the main process from a folder laid out as the release job
// writes it (host.md, The index): `index.json`, then each package's files under `packages/<id>/<version>/`. Each
// file is checked against the index's SHA-256 before it's used (H7). A package written for another major of the
// spec, or a later minor than this host reads, isn't run (H8). One whose `needs` this host can't give is listed as
// unavailable, with the reason, and never run in part (H6). And one working folder, a package in no index, for
// development: its `manifest.json` as its author wrote it and its `source.js` as the tools build it, listed as
// unreleased. A package whose site pages run a function has its `page.js` too, read and checked the same way. Of a
// sign-in (`auth`), the site's own page in Shiori Desktop's window is given (windowSignIn), and pasting the site's
// cookies into one (pastedSignIn); a source with another kind runs signed out, and says so in `without`.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { ID, manifestFaults, needsOf, publishedFaults } from '../../src/sources/manifest.ts';
import { SPEC, type Manifest, type Published } from '../../src/sources/types.ts';
import { versionIn } from '../../src/sources/version.ts';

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
  /** In no index: a working folder's. */
  unreleased?: true;
  /** Why it can't run here. Empty: it can. */
  unavailable: Reason[];
  /** What it offers that this host can't give yet, and it runs without. */
  without: Reason[];
}

/** What this host gives beyond requests (`needs`): site pages that ask for a source, or earn it a token or a pass. */
export const GIVES: readonly string[] = ['page'];
// A check that wants more than a page that runs (`check: true`) is not one Shiori Desktop's windows pass.
const NEEDS: Record<string, string> = {
  check: 'its site lets it in only once a check in the site\'s own page is passed, and Shiori Desktop\'s windows don\'t pass such checks',
};
const FILE = /^[a-z0-9][a-z0-9_-]*\.[a-z]+$/i;
const [MAJOR, MINOR] = SPEC.split('.').map(Number);

/**
 * The sources in the index at `index` and the working folder at `working`, either left out for none. `gives`: what the
 * working folder's package may need beyond what this host gives, for the development start alone, which runs the cases
 * that don't need it and leaves out those that do.
 */
export async function readInstalled(at: { index?: string | undefined; working?: string | undefined; gives?: string[] }): Promise<Installed[]> {
  const listed = at.index ? await fromIndex(at.index) : [];
  if (!at.working) return listed;
  const own = await fromWorking(at.working, at.gives ?? []);
  return [...listed.filter((p) => p.id !== own.id), own];
}

async function fromIndex(dir: string): Promise<Installed[]> {
  let index: { format?: unknown; packages?: unknown };
  try { index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')); } catch (e) {
    console.warn('[shiori] the sources\' index can\'t be read:', (e as Error).message);
    return [];
  }
  if (index?.format !== 1 || !Array.isArray(index.packages)) { console.warn('[shiori] the sources\' index is of no format this reads'); return []; }
  const out: Installed[] = [];
  for (const entry of index.packages as Record<string, unknown>[]) {
    if (typeof entry?.id !== 'string' || !ID.test(entry.id)) { console.warn('[shiori] the sources\' index lists a package with no id'); continue; }
    out.push(await fromEntry(dir, entry));
  }
  return out;
}

async function fromEntry(dir: string, entry: Record<string, unknown>): Promise<Installed> {
  const id = entry.id as string;
  const version = versionIn(entry.version);
  const listed = (unavailable: Reason[]): Installed => ({ id, version, name: typeof entry.name === 'string' ? entry.name : id, unavailable, without: [] });
  const files = entry.files as Record<string, unknown> | undefined;
  if (!version || entry.path !== `packages/${id}/${version}/` || typeof files !== 'object' || files === null
    || !('manifest.json' in files) || !('source.js' in files)) return listed([{ why: 'index', says: 'its entry in the index isn\'t one this reads' }]);
  const spec = specReason(entry.spec);
  if (spec) return listed([spec]);

  // Every file the index names, checked whole before anything of it is used (H7).
  const read: Record<string, Buffer> = {};
  for (const [name, hash] of Object.entries(files)) {
    if (!FILE.test(name) || typeof hash !== 'string') return listed([{ why: 'index', says: `its entry names "${name}", which isn't a file of a package` }]);
    try { read[name] = await readFile(join(dir, entry.path, name)); } catch { return listed([{ why: 'files', says: `${name} is missing` }]); }
    if (createHash('sha256').update(read[name]!).digest('hex') !== hash.toLowerCase()) return listed([{ why: 'files', says: `${name} isn't the file the index names` }]);
  }
  const found = fromFiles(read['manifest.json']!, read['source.js']!, read['page.js'], publishedFaults);
  if ('fault' in found) return listed([found.fault]);
  const m = found.manifest as Published;
  const hosts = m.hosts.map((h) => (typeof h === 'string' ? h : h.host));
  if (m.id !== id || versionIn(m.version) !== version || m.spec !== entry.spec || JSON.stringify(hosts) !== JSON.stringify(entry.hosts)) {
    return listed([{ why: 'index', says: 'its manifest says another id, version, spec or hosts than its entry in the index' }]);
  }
  return { ...ruled(found, entry.needs), version };
}

async function fromWorking(dir: string, gives: string[]): Promise<Installed> {
  // (One that can't be read is named by its folder.)
  const named = basename(resolve(dir));
  const listed = (fault: Reason): Installed => ({ id: named, version: null, name: named, unreleased: true, unavailable: [fault], without: [] });
  let manifest: Buffer, script: Buffer;
  try { [manifest, script] = await Promise.all([readFile(join(dir, 'manifest.json')), readFile(join(dir, 'source.js'))]); } catch {
    return listed({ why: 'files', says: 'the working folder holds no manifest.json and source.js' });
  }
  const page = await readFile(join(dir, 'page.js')).catch(() => undefined);
  const found = fromFiles(manifest, script, page, manifestFaults);
  if ('fault' in found) return listed(found.fault);
  return { ...ruled(found, undefined, gives), unreleased: true };
}

/** Whether an index's entry already says its package can't run here: by its spec, or a need this host doesn't give. */
export const cantRun = (entry: { spec?: unknown; needs?: unknown }): boolean =>
  !!specReason(entry.spec) || (Array.isArray(entry.needs) && entry.needs.some((need) => !GIVES.includes(String(need))));

interface Found { manifest: Manifest; script: string; page?: string }

// A manifest and its scripts, read: the manifest held to `faultsOf` (a published one's check, or its author's), and
// the page script there where a site page runs a function.
function fromFiles(manifest: Buffer, script: Buffer, page: Buffer | undefined, faultsOf: typeof manifestFaults): Found | { fault: Reason } {
  let value: Record<string, unknown>;
  try { value = JSON.parse(manifest.toString('utf8')); } catch { return { fault: { why: 'manifest', says: 'its manifest isn\'t JSON' } }; }
  const spec = specReason(value?.spec);
  if (spec) return { fault: spec };
  const faults = faultsOf(value);
  if (faults.length) return { fault: { why: 'manifest', says: `its manifest doesn't fit: ${faults.slice(0, 3).map((f) => `${f.at} ${f.says}`).join('; ')}` } };
  const m = value as unknown as Manifest;
  const runs = !!m.pages?.some((p) => p.run);
  if (runs && !page) return { fault: { why: 'files', says: 'page.js is missing, and its site pages run it' } };
  return { manifest: m, script: script.toString('utf8'), ...(runs ? { page: page!.toString('utf8') } : {}) };
}

// What it can't do here (H6), and what it runs without.
function ruled({ manifest, script, page }: Found, indexNeeds: unknown, gives: string[] = []): Installed {
  const declared = [(manifest as Partial<Published>).needs, indexNeeds].flatMap((needs) => (Array.isArray(needs) ? needs.map(String) : []));
  const needs = [...new Set([...needsOf(manifest), ...declared])].filter((need) => !GIVES.includes(need) && !gives.includes(need));
  const unavailable = needs.map((need) => ({ why: need in NEEDS ? need : 'needs', says: NEEDS[need] ?? `it needs "${need}", which this Shiori Desktop doesn't know: it needs an update` }));
  const without = manifest.auth && !windowSignIn(manifest) && !pastedSignIn(manifest) ? [{ why: 'sign-in', says: SIGNED_OUT[manifest.auth.kind] }] : [];
  return { id: manifest.id, version: null, name: manifest.name, manifest, ...(unavailable.length ? {} : { script, ...(page !== undefined ? { page } : {}) }), unavailable, without };
}

// Why a source with a sign-in runs signed out here, by the kind of its sign-in. (A key: the main process keeps one and
// hands it to the gate (keys.ts, surface.ts), but nothing here lets a person enter it yet: the source's secret setting
// drawn in its settings, kept by keys.ts, removed by signing out; and the budget told who is signed in, for the
// limits a key raises.)
const SIGNED_OUT: Record<NonNullable<Manifest['auth']>['kind'], string> = {
  window: 'its sign-in names cookies of a site it doesn\'t ask, which signing out would clear: it runs signed out',
  cookies: 'its sign-in names cookies of a site it doesn\'t ask, which signing out would clear: it runs signed out',
  key: 'signing in with a key its site gave isn\'t in Shiori Desktop: it runs signed out',
};
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/**
 * The sign-in a source offers here (requests.md, Accounts): its site's own sign-in page, opened in Shiori Desktop's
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

function specReason(spec: unknown): Reason | null {
  const m = typeof spec === 'string' ? /^(\d+)\.(\d+)$/.exec(spec) : null;
  if (!m) return { why: 'spec', says: 'it says no spec it was written against' };
  if (Number(m[1]) !== MAJOR || Number(m[2]) > MINOR!) return { why: 'spec', says: `it's written for spec ${spec}, and this Shiori Desktop reads ${SPEC}: it needs an update of Shiori Desktop` };
  return null;
}
