// repositories.ts — the repositories a person added, and the sources installed from them (host.md, H7, H8 and The
// index). A repository is a folder on the web laid out as the release job writes it: `index.json`, then each package's
// files under `packages/<id>/<version>/`. What is installed is a folder of the same layout in the app's data, holding
// only the packages chosen, so packages.ts reads and checks it as it does any other; each entry of its index says the
// repository it came `from`. Beside it, `repositories.json` keeps the repositories added and the index each last gave.
//
// Installing fetches the package's files into a folder of its own first and reads it there with that same reader: only
// one that runs here, each file the one the index names, takes its place. An update that can't isn't installed, and
// the version there keeps running. An update that reaches a site the version before didn't is installed only once the
// person has accepted those sites. Nothing is installed or updated unasked.
//
// Every address asked is https, asked with no cookies; an answer over its size is refused. Calls run one after another.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ID } from '../../src/sources/manifest.ts';
import type { Index, IndexEntry } from '../../src/sources/types.ts';
import { declaredHosts, httpsAddress } from '../../src/sources/hosts.ts';
import { isLater, versionIn } from '../../src/sources/version.ts';
import { cantRun, readInstalled } from './packages.ts';

/** What an ask is told where it can't be done. `hosts`: the update also reaches `hosts`, for the person to accept. */
export type Refusal = { ok: false; code: 'address' | 'unreachable' | 'no-index' | 'already' | 'failed'; message: string }
  | { ok: false; code: 'hosts'; hosts: string[] };
export type Answer = { ok: true; state: State } | Refusal;

/** A source as Settings lists it: once, whichever repositories have it. */
export interface Offer {
  id: string; name: string; names?: Record<string, string>; adult: boolean;
  /** The first host it names: the site. */
  site: string;
  /** The version installed (null: none), and the one its repository has. */
  installed: string | null; version: string;
  /** Its repository, by address and by name: the one it was installed from (added still or not), else the first
   *  added of those with its latest version. */
  from: string; by: string;
  /** The version there comes after the one installed, and can run here. */
  update?: true;
  /** It isn't installed, and can't run in this Shiori Desktop. */
  unavailable?: true;
}
export interface State {
  repositories: { url: string; name: string; /** Its index couldn't be read the last time it was asked. */ failed?: true }[];
  sources: Offer[];
}

type Kept = IndexEntry & { from: string };
interface Added { url: string; index: IndexEntry[]; failed?: true }

const ICON_MOST = 128 * 1024, INDEX_MOST = 4 * 1024 * 1024, FILE_MOST = 8 * 1024 * 1024, LONGEST = 30_000;
const FOLDER = 'packages', LIST = 'repositories.json', INDEX = 'index.json';

/**
 * Where the index of the repository a person wrote may be, in the order to try: the address itself where it is a
 * `.json`; for a repository on GitHub, its `repo` branch, then its default one (or the branch the address names); else
 * `index.json` under the address. Empty where it isn't an https address.
 */
export function indexAddresses(text: string): string[] {
  const written = text.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(written) ? written : `https://${written}`);
  if (!url || url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return [];
  url.hash = '';
  const parts = url.pathname.split('/').filter(Boolean);
  if (/^(www\.)?github\.com$/.test(url.hostname) && parts.length >= 2) {
    const [owner, repo, kind, ...rest] = parts as [string, string, ...string[]];
    const raw = (path: string) => `https://raw.githubusercontent.com/${owner}/${repo.replace(/\.git$/, '')}/${path}`;
    if ((kind === 'blob' || kind === 'raw') && url.pathname.endsWith('.json')) return [raw(rest.join('/'))];
    if (kind === 'tree' && rest.length) return [raw(`${rest.join('/')}/${INDEX}`)];
    return [raw(`repo/${INDEX}`), raw(`HEAD/${INDEX}`)];
  }
  if (url.pathname.endsWith('.json')) return [url.href];
  return [new URL(INDEX, `${url.origin}${url.pathname.replace(/\/*$/, '/')}`).href];
}

/** A repository's name, from its index's address: the owner's and the repository's on GitHub, else the site and folder. */
function nameOf(url: string): string {
  const { hostname, pathname } = new URL(url);
  const parts = pathname.split('/').filter(Boolean);
  return hostname === 'raw.githubusercontent.com' ? parts.slice(0, 2).join('/') : [hostname, ...parts.slice(0, -1)].join('/');
}

// The type of an icon, by its first bytes; null where it is no picture.
function pictureType(b: Buffer): string | null {
  const start = b.toString('latin1', 0, 12);
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('GIF8')) return 'image/gif';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  if (start.startsWith('\0\0\x01\0')) return 'image/x-icon';
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)?(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(b.toString('utf8', 0, 2000)) ? 'image/svg+xml' : null;
}

// An index's entries, those of a form Settings can list (what the files say is checked as one is installed).
function entriesOf(text: string): IndexEntry[] | null {
  let index: Partial<Index> | null;
  try { index = JSON.parse(text) as Partial<Index>; } catch { return null; }
  if (index?.format !== 1 || !Array.isArray(index.packages)) return null;
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
  const seen = new Set<string>();
  return index.packages.flatMap((e) => {
    const version = versionIn(e?.version);
    const fits = !!e && typeof e.id === 'string' && ID.test(e.id) && !seen.has(e.id) && version !== null
      && typeof e.name === 'string' && !!e.name.trim() && strings(e.hosts) && e.path === `packages/${e.id}/${version}/`
      && !!e.files && typeof e.files === 'object';
    if (!fits) return [];
    seen.add(e.id);
    return [{ ...e, version: version! }];
  });
}

export function sourceRepositories(o: {
  /** The folder they are kept in. */
  dir: string;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Told once what is installed changed, with the sources it changed for. */
  changed(ids: string[]): void;
  /** Before source `id` is removed: its sign-in goes. */
  removing(id: string): Promise<void>;
}) {
  const at = (...path: string[]) => join(o.dir, ...path);
  const read = async <T>(file: string, none: T): Promise<T> => {
    try { return JSON.parse(await readFile(at(file), 'utf8')) as T; } catch { return none; }
  };
  // Written whole, then put in its place.
  const write = async (file: string, value: unknown) => {
    await mkdir(o.dir, { recursive: true });
    await writeFile(at(`${file}.new`), JSON.stringify(value, null, 2));
    await rename(at(`${file}.new`), at(file));
  };
  // (Builds from before a version could be 1.1 kept it as a number, in both lists.)
  const said = <T extends IndexEntry>(entries: T[]): T[] => entries.map((e) => ({ ...e, version: versionIn(e.version)! }));
  const added = async () => (await read<{ repositories: Added[] }>(LIST, { repositories: [] })).repositories.map((r) => ({ ...r, index: said(r.index) }));
  const keep = (repositories: Added[]) => write(LIST, { format: 1, repositories });
  const installed = async () => said((await read<{ packages: Kept[] }>(INDEX, { packages: [] })).packages);
  const install = (packages: Kept[]) => write(INDEX, { format: 1, spec: '1', made: new Date().toISOString(), packages });

  // What `url` answers: its bytes, or why there are none (`missing`: there is no such file).
  async function get(url: string, most: number, redirect: RequestRedirect = 'follow'): Promise<Buffer | { missing: boolean; message: string }> {
    try {
      const res = await o.fetch(url, { credentials: 'omit', cache: 'no-cache', redirect, signal: AbortSignal.timeout(LONGEST) });
      if (res.url && !res.url.startsWith('https:')) return { missing: false, message: `${url} led to an address that isn't https` };
      if (!res.ok) return { missing: res.status === 404 || res.status === 410, message: `${url} answered ${res.status}` };
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += part.byteLength;
        if (size > most) return { missing: false, message: `${url} is too large` };
        parts.push(part);
      }
      return Buffer.concat(parts);
    } catch (e) { return { missing: false, message: `${url}: ${(e as Error).message}` }; }
  }
  const failed = (message: string): Refusal => ({ ok: false, code: 'failed', message });

  async function state(): Promise<State> {
    const repositories = await added(), here = await installed();
    const offered = repositories.flatMap(({ url, index }) => index.map((entry) => ({ entry, url })));
    const sources = new Map<string, Offer>();
    const offer = (e: IndexEntry, url: string, own?: Kept): Offer => ({
      id: e.id, name: e.name, ...(e.names ? { names: e.names } : {}), adult: !!e.adult, site: (e.hosts[0] ?? e.id).replace(/^\*\./, ''),
      installed: own?.version ?? null, version: e.version, from: url, by: nameOf(url),
      ...(own ? (isLater(e.version, own.version) && !cantRun(e) ? { update: true as const } : {}) : cantRun(e) ? { unavailable: true as const } : {}),
    });
    // (One installed is its own repository's, as that has it now, or as it was installed where that has it no more.)
    for (const own of here) sources.set(own.id, offer(offered.find(({ entry, url }) => entry.id === own.id && url === own.from)?.entry ?? own, own.from, own));
    for (const { entry, url } of offered) {
      const had = sources.get(entry.id);
      if (!had || (had.installed === null && isLater(entry.version, had.version))) sources.set(entry.id, offer(entry, url));
    }
    return { repositories: repositories.map(({ url, failed: bad }) => ({ url, name: nameOf(url), ...(bad ? { failed: true as const } : {}) })), sources: [...sources.values()] };
  }
  const now = async (): Promise<Answer> => ({ ok: true, state: await state() });

  const calls = {
    state: now,
    /** Adds the repository at the address written. */
    async add(text: unknown): Promise<Answer> {
      const addresses = indexAddresses(String(text ?? ''));
      if (!addresses.length) return { ok: false, code: 'address', message: 'not an https address' };
      const repositories = await added();
      if (repositories.some((r) => addresses.includes(r.url))) return { ok: false, code: 'already', message: 'it is added' };
      let why: Refusal = { ok: false, code: 'no-index', message: 'no index there' };
      for (const url of addresses) {
        const got = await get(url, INDEX_MOST);
        if (!Buffer.isBuffer(got)) { if (!got.missing) why = { ok: false, code: 'unreachable', message: got.message }; continue; }
        const index = entriesOf(got.toString('utf8'));
        if (!index) continue;
        await keep([...repositories, { url, index }]);
        return now();
      }
      return why;
    },
    /** Removes a repository. What was installed from it stays. */
    async remove(url: unknown): Promise<Answer> {
      await keep((await added()).filter((r) => r.url !== url));
      return now();
    },
    /** Asks every repository for its index again; one that can't be read keeps the one it had. */
    async refresh(): Promise<Answer> {
      await keep(await Promise.all((await added()).map(async ({ url, index }): Promise<Added> => {
        const got = await get(url, INDEX_MOST);
        const fresh = Buffer.isBuffer(got) ? entriesOf(got.toString('utf8')) : null;
        return fresh ? { url, index: fresh } : { url, index, failed: true };
      })));
      return now();
    },
    /**
     * Installs source `id` of repository `url`, or updates it. `accepted`: the sites a person accepted that the version
     * installed doesn't reach.
     */
    async install(url: unknown, id: unknown, accepted: unknown): Promise<Answer> {
      const entry = (await added()).find((r) => r.url === url)?.index.find((e) => e.id === id);
      const packages = await installed(), was = packages.find((p) => p.id === id);
      if (!entry) return failed('no such source there');
      if (was && was.from !== url) return failed('it is installed from another repository');
      if (was && !isLater(entry.version, was.version)) return now();
      const more = was ? entry.hosts.filter((host) => !was.hosts.includes(host)) : [];
      if (more.some((host) => !Array.isArray(accepted) || !accepted.includes(host))) return { ok: false, code: 'hosts', hosts: more };

      const fresh = at('incoming');
      await rm(fresh, { recursive: true, force: true });
      try {
        const names = Object.keys(entry.files);
        if (names.length > 16 || names.some((name) => !/^[a-z][a-z0-9-]*\.(?:json|js)$/.test(name))) return failed('it names a file no package has');
        await mkdir(join(fresh, entry.path), { recursive: true });
        const got = await Promise.all(names.map((name) => get(new URL(entry.path + name, String(url)).href, FILE_MOST)));
        for (const [i, name] of names.entries()) {
          const file = got[i]!;
          if (!Buffer.isBuffer(file)) return { ok: false, code: 'unreachable', message: file.message };
          await writeFile(join(fresh, entry.path, name), file);
        }
        await writeFile(join(fresh, INDEX), JSON.stringify({ format: 1, packages: [entry] }));
        const [found] = await readInstalled({ index: fresh });
        if (!found || found.unavailable.length) return failed(found?.unavailable[0]?.says ?? 'it can\'t be read');
        await mkdir(at(FOLDER, entry.id), { recursive: true });
        await rm(at(entry.path), { recursive: true, force: true });
        await rename(join(fresh, entry.path), at(entry.path));
        await install([...packages.filter((p) => p.id !== id), { ...entry, from: String(url) }].sort((a, b) => (a.id < b.id ? -1 : 1)));
        if (was) await rm(at(was.path), { recursive: true, force: true }).catch(() => {});
      } catch (e) { return failed((e as Error).message); } finally { await rm(fresh, { recursive: true, force: true }).catch(() => {}); }
      o.changed([entry.id]);
      return now();
    },
    /** Removes installed source `id`, signed out of first. The library's galleries of it stay. */
    async uninstall(id: unknown): Promise<Answer> {
      const packages = await installed();
      if (typeof id !== 'string' || !packages.some((p) => p.id === id)) return now();
      await o.removing(id);
      await install(packages.filter((p) => p.id !== id));
      await rm(at(FOLDER, id), { recursive: true, force: true }).catch(() => {});
      o.changed([id]);
      return now();
    },
  };

  // The icon of source `id`, installed or offered, as a `data:` address: the one its entry names, on one of its own
  // hosts (or drawn in the entry itself). Null where it names none, or none comes.
  async function icon(id: unknown): Promise<string | null> {
    const named = [...(await added()).flatMap((r) => r.index), ...await installed()].find((e) => e.id === id && typeof e.icon === 'string');
    if (!named?.icon) return null;
    if (/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(named.icon)) return named.icon;
    if (!httpsAddress(named.icon) || !declaredHosts(named.hosts).fits(new URL(named.icon))) return null;
    const got = await get(named.icon, ICON_MOST, 'error');
    const type = Buffer.isBuffer(got) ? pictureType(got) : null;
    return type ? `data:${type};base64,${(got as Buffer).toString('base64')}` : null;
  }

  let last: Promise<unknown> = Promise.resolve();
  return {
    icon,
    /** The folder installed sources are read from, or undefined before the first is installed. */
    folder: async () => ((await installed()).length ? o.dir : undefined),
    /** One call of the above, after those before it. */
    ask(action: unknown, ...args: unknown[]): Promise<Answer> {
      if (typeof action !== 'string' || !Object.hasOwn(calls, action)) return Promise.reject(new Error('no such call'));
      const run = calls[action as keyof typeof calls] as (...args: unknown[]) => Promise<Answer>;
      const mine = last.then(() => run(...args));
      last = mine.catch(() => {});
      return mine;
    },
  };
}
