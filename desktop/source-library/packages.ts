// packages.ts — the sources installed here, read by the main process from a folder laid out as the release job
// writes it (host.md, The index): `index.json`, then each package's files under `packages/<id>/<version>/`. Each
// file is checked against the index's SHA-256 before it's used (H7). A package written for another major of the
// spec, or a later minor than this host reads, isn't run (H8). One whose `needs` this host can't give is listed as
// unavailable, with the reason, and never run in part (H6). And one working folder, a package in no index, for
// development: its `manifest.json` and `source.js` as the tools pack them, listed as unreleased.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { ID, manifestFaults, needsOf } from '../../src/sources/manifest.ts';
import { SPEC, type Manifest, type Published } from '../../src/sources/types.ts';

/** Why a source can't run here, or what of it this host can't give: a word to tell it by, and a sentence. */
export interface Reason { why: string; says: string }

export interface Installed {
  id: string;
  /** Its published version. Null for a working folder's package that says none. */
  version: number | null;
  name: string;
  /** Its manifest, where it was read and fits. */
  manifest?: Manifest;
  /** Its `source.js` as checked, where it can run. */
  script?: string;
  /** In no index: a working folder's. */
  unreleased?: true;
  /** Why it can't run here. Empty: it can. */
  unavailable: Reason[];
  /** What it offers that this host can't give yet, and it runs without. */
  without: Reason[];
}

/** What this host gives beyond requests (`needs`). None yet: site pages come later. */
const GIVES: readonly string[] = [];
const NEEDS: Record<string, string> = {
  page: 'it opens pages of its site, which Shiori Desktop can\'t do yet',
  check: 'it passes its site\'s check in a page of the site, which Shiori Desktop can\'t do yet',
};
const PUBLISHED = ['version', 'calls', 'needs', 'sourceHash'] as const;
const FILE = /^[a-z0-9][a-z0-9_-]*\.[a-z]+$/i;
const [MAJOR, MINOR] = SPEC.split('.').map(Number);

/** The sources in the index at `index` and the working folder at `working`, either left out for none. */
export async function readInstalled(at: { index?: string | undefined; working?: string | undefined }): Promise<Installed[]> {
  const listed = at.index ? await fromIndex(at.index) : [];
  if (!at.working) return listed;
  const own = await fromWorking(at.working);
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
  const version = Number.isInteger(entry.version) && (entry.version as number) > 0 ? entry.version as number : null;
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
  const found = fromFiles(read['manifest.json']!, read['source.js']!);
  if ('fault' in found) return listed([found.fault]);
  const m = found.manifest as Partial<Published>;
  const hosts = m.hosts!.map((h) => (typeof h === 'string' ? h : h.host));
  if (m.id !== id || m.version !== version || m.spec !== entry.spec || JSON.stringify(hosts) !== JSON.stringify(entry.hosts)) {
    return listed([{ why: 'index', says: 'its manifest says another id, version, spec or hosts than its entry in the index' }]);
  }
  return { ...ruled(found.manifest, found.script, entry.needs), version };
}

async function fromWorking(dir: string): Promise<Installed> {
  // (One that can't be read is named by its folder.)
  const named = basename(resolve(dir));
  const listed = (fault: Reason): Installed => ({ id: named, version: null, name: named, unreleased: true, unavailable: [fault], without: [] });
  let manifest: Buffer, script: Buffer;
  try { [manifest, script] = await Promise.all([readFile(join(dir, 'manifest.json')), readFile(join(dir, 'source.js'))]); } catch {
    return listed({ why: 'files', says: 'the working folder holds no manifest.json and source.js' });
  }
  const found = fromFiles(manifest, script);
  if ('fault' in found) return listed(found.fault);
  const version = (found.manifest as Partial<Published>).version;
  return { ...ruled(found.manifest, found.script, undefined), version: typeof version === 'number' ? version : null, unreleased: true };
}

// A manifest and its script, read: the manifest as the schema has it, without what the release job adds.
function fromFiles(manifest: Buffer, script: Buffer): { manifest: Manifest; script: string } | { fault: Reason } {
  let value: Record<string, unknown>;
  try { value = JSON.parse(manifest.toString('utf8')); } catch { return { fault: { why: 'manifest', says: 'its manifest isn\'t JSON' } }; }
  const spec = specReason(value?.spec);
  if (spec) return { fault: spec };
  const authored = Object.fromEntries(Object.entries(value).filter(([name]) => !(PUBLISHED as readonly string[]).includes(name)));
  const faults = manifestFaults(authored);
  if (faults.length) return { fault: { why: 'manifest', says: `its manifest doesn't fit: ${faults.slice(0, 3).map((f) => `${f.at} ${f.says}`).join('; ')}` } };
  return { manifest: value as unknown as Manifest, script: script.toString('utf8') };
}

// What it can't do here (H6), and what it runs without.
function ruled(manifest: Manifest, script: string, indexNeeds: unknown): Installed {
  const declared = [(manifest as Partial<Published>).needs, indexNeeds].flatMap((needs) => (Array.isArray(needs) ? needs.map(String) : []));
  const needs = [...new Set([...needsOf(manifest), ...declared])].filter((need) => !GIVES.includes(need));
  const unavailable = needs.map((need) => ({ why: need in NEEDS ? need : 'needs', says: NEEDS[need] ?? `it needs "${need}", which this Shiori Desktop doesn't know: it needs an update` }));
  const without = manifest.auth ? [{ why: 'sign-in', says: 'signing in to its site isn\'t in Shiori Desktop yet: it runs signed out' }] : [];
  return { id: manifest.id, version: null, name: manifest.name, manifest, ...(unavailable.length ? {} : { script }), unavailable, without };
}

function specReason(spec: unknown): Reason | null {
  const m = typeof spec === 'string' ? /^(\d+)\.(\d+)$/.exec(spec) : null;
  if (!m) return { why: 'spec', says: 'it says no spec it was written against' };
  if (Number(m[1]) !== MAJOR || Number(m[2]) > MINOR!) return { why: 'spec', says: `it's written for spec ${spec}, and this Shiori Desktop reads ${SPEC}: it needs an update of Shiori Desktop` };
  return null;
}
