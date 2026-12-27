// repositories.ts — the repositories a person added, and the sources installed from them (host.md, H7, H8 and The
// index). A repository is a folder on the web laid out as the release job writes it: `index.json`, then each package's
// files under `packages/<id>/<version>/`. What is installed is kept in the same layout by the host (Store), holding
// only the packages chosen, so packages.ts reads and checks it as it does any other; each entry of its index says the
// repository it came `from`. Beside it, `repositories.json` keeps the repositories added and the index each last gave.
//
// Installing fetches the package's files into a folder of its own first and reads it there with that same reader: only
// one that runs here, each file the one the index names, takes its place. An update that can't isn't installed, and
// the version there keeps running. An update that reaches a site the version before didn't is installed only once the
// person has accepted those sites. Nothing is installed or updated unasked.
//
// A repository may serve selections of its sources, each at an address of its own (host.md, Selections): one added in
// the place of another is the same repository, so what was installed from it keeps being updated. Which addresses are
// the same is said by the repository already trusted, never by the one being added (isSelectionOf).
//
// Every address asked is https, asked with no cookies; an answer over its size is refused. Calls run one after another.
import { declaredHosts, httpsAddress } from './hosts.ts';
import { ID } from './manifest.ts';
import { asksFirst, cantRun, readIndex, type Files, type Host } from './packages.ts';
import { settingsOf, sourceSettings, type Secrets, type Shown } from './settings.ts';
import type { Index, IndexEntry, Json, Manifest } from './types.ts';
import { isLater, versionIn } from './version.ts';

/** Where a host keeps what is installed: files by path, `/` between folders. */
export interface Store extends Files {
  /** Writes a file whole, or leaves the one there. */
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** Removes a file, or a folder and all in it; nothing where there is none. */
  remove(path: string): Promise<void>;
  /** Puts folder `from` in the place of `to`. */
  move(from: string, to: string): Promise<void>;
}

/** What an ask is told where it can't be done. `hosts`: the update also reaches `hosts`, for the person to accept. */
export type Refusal = { ok: false; code: 'address' | 'unreachable' | 'no-index' | 'already' | 'failed'; message: string }
  | { ok: false; code: 'hosts'; hosts: string[] };
export type Answer = { ok: true; state: State; /** Those asked for. */ settings?: Shown[] } | Refusal;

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
  /** It isn't installed, and can't run in this host: whether a newer one may run it (packages.ts `cantRun`). */
  unavailable?: 'update' | 'here';
  /** To install it, the person first lets the host have these it needs (packages.ts `asksFirst`). */
  asks?: string[];
  /** It is installed, and has settings to choose. */
  settings?: true;
}
export interface State {
  repositories: { url: string; name: string; /** Its index couldn't be read the last time it was asked. */ failed?: true }[];
  sources: Offer[];
}

type Kept = IndexEntry & { from: string; /** What its repository said as `base`, once that is removed. */ base?: string };
interface Added { url: string; index: IndexEntry[]; base?: string; failed?: true }

const INCOMING = 'incoming/';
/** The largest an icon may be. */
export const ICON_MOST = 128 * 1024;
const INDEX_MOST = 4 * 1024 * 1024, FILE_MOST = 8 * 1024 * 1024, LONGEST = 30_000;
const FOLDER = 'packages', LIST = 'repositories.json', INDEX = 'index.json';

const words = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

/** The type of an icon, by its first bytes; null where it is no picture. */
export function iconType(b: Uint8Array): string | null {
  const start = String.fromCharCode(...b.subarray(0, 12));
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('GIF8')) return 'image/gif';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  if (start.startsWith('\0\0\x01\0')) return 'image/x-icon';
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)?(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(words(b.subarray(0, 2000))) ? 'image/svg+xml' : null;
}

/**
 * Whether index `url` is a selection of the repository that said `base`: that very address, then at most one part more.
 * Nothing before the last part may differ, so another site, or another folder of the same one, never is.
 */
export function isSelectionOf(base: unknown, url: string): base is string {
  const at = typeof base === 'string' ? URL.parse(base) : null;
  if (!at || at.protocol !== 'https:' || base !== at.origin + at.pathname || !base.endsWith('/')) return false;
  return url.startsWith(base) && /^(?:[A-Za-z0-9_~-]+\/)?index\.json$/.test(url.slice(base.length));
}

// What the index at `url` says, null where it isn't one. Its `base` counts only where `url` itself is of it.
function indexIn(text: string, url: string): Omit<Added, 'url'> | null {
  const index = entriesOf(text);
  if (!index) return null;
  const { base } = JSON.parse(text) as Partial<Index>;
  return { index, ...(isSelectionOf(base, url) ? { base } : {}) };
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
  store: Store;
  host: Host;
  /** What an address a person wrote means, and what a repository is called (desktop/source-library/addresses.ts). */
  addresses: { indexAddresses(text: string): string[]; nameOf(url: string): string };
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Told once what is installed changed, with the sources it changed for. */
  changed(ids: string[]): void;
  /** Before source `id` is removed: its sign-in goes. */
  removing(id: string): Promise<void>;
  /** Where the host keeps the keys a person enters. */
  secrets: Secrets;
  /** Told once the person changed settings of source `id`. */
  tuned(id: string): void;
}) {
  const read = async <T>(file: string, none: T): Promise<T> => {
    const bytes = await o.store.read(file);
    try { return bytes ? JSON.parse(words(bytes)) as T : none; } catch { return none; }
  };
  const write = (file: string, value: unknown) => o.store.write(file, new TextEncoder().encode(JSON.stringify(value, null, 2)));
  // (Builds from before a version could be 1.1 kept it as a number, in both lists.)
  const said = <T extends IndexEntry>(entries: T[]): T[] => entries.map((e) => ({ ...e, version: versionIn(e.version)! }));
  const added = async () => (await read<{ repositories: Added[] }>(LIST, { repositories: [] })).repositories.map((r) => ({ ...r, index: said(r.index) }));
  const keep = (repositories: Added[]) => write(LIST, { format: 1, repositories });
  const installed = async () => said((await read<{ packages: Kept[] }>(INDEX, { packages: [] })).packages);
  const install = (packages: Kept[]) => write(INDEX, { format: 1, spec: '1', made: new Date().toISOString(), packages });

  const settings = sourceSettings(o);
  const settingsHere = async (id: unknown, packages?: Kept[]) => {
    const own = (packages ?? await installed()).find((p) => p.id === id);
    return own ? settingsOf(await read<Partial<Manifest> | null>(`${own.path}manifest.json`, null)) : [];
  };

  // What `url` answers: its bytes, or why there are none (`missing`: there is no such file).
  async function get(url: string, most: number, redirect: RequestRedirect = 'follow'): Promise<Uint8Array | { missing: boolean; message: string }> {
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
      const whole = new Uint8Array(size);
      for (let to = 0, i = 0; i < parts.length; to += parts[i++]!.byteLength) whole.set(parts[i]!, to);
      return whole;
    } catch (e) { return { missing: false, message: `${url}: ${(e as Error).message}` }; }
  }
  const failed = (message: string): Refusal => ({ ok: false, code: 'failed', message });

  async function state(): Promise<State> {
    const repositories = await added(), here = await installed();
    const offered = repositories.flatMap(({ url, index }) => index.map((entry) => ({ entry, url })));
    const sources = new Map<string, Offer>();
    const offer = (e: IndexEntry, url: string, own?: Kept): Offer => {
      const cant = cantRun(e, o.host), asks = asksFirst(e, o.host);
      return {
        id: e.id, name: e.name, ...(e.names ? { names: e.names } : {}), adult: !!e.adult, site: (e.hosts[0] ?? e.id).replace(/^\*\./, ''),
        installed: own?.version ?? null, version: e.version, from: url, by: o.addresses.nameOf(url),
        ...(own ? (isLater(e.version, own.version) && !cant ? { update: true as const } : {}) : cant ? { unavailable: cant } : {}),
        ...(asks.length ? { asks } : {}),
      };
    };
    // (One installed is its own repository's, as that has it now, or as it was installed where that has it no more.)
    for (const own of here) sources.set(own.id, offer(offered.find(({ entry, url }) => entry.id === own.id && url === own.from)?.entry ?? own, own.from, own));
    for (const own of here) if ((await settingsHere(own.id, here)).length) sources.get(own.id)!.settings = true;
    for (const { entry, url } of offered) {
      const had = sources.get(entry.id);
      if (!had || (had.installed === null && isLater(entry.version, had.version))) sources.set(entry.id, offer(entry, url));
    }
    return { repositories: repositories.map(({ url, failed: bad }) => ({ url, name: o.addresses.nameOf(url), ...(bad ? { failed: true as const } : {}) })), sources: [...sources.values()] };
  }
  const now = async (): Promise<Answer> => ({ ok: true, state: await state() });

  const calls = {
    state: now,
    /** Adds the repository at the address written: in the place of the one added before, where it is another selection of it. */
    async add(text: unknown): Promise<Answer> {
      const addresses = o.addresses.indexAddresses(String(text ?? ''));
      if (!addresses.length) return { ok: false, code: 'address', message: 'not an https address' };
      const repositories = await added();
      if (repositories.some((r) => addresses.includes(r.url))) return { ok: false, code: 'already', message: 'it is added' };
      let why: Refusal = { ok: false, code: 'no-index', message: 'no index there' };
      for (const url of addresses) {
        const got = await get(url, INDEX_MOST);
        if (!(got instanceof Uint8Array)) { if (!got.missing) why = { ok: false, code: 'unreachable', message: got.message }; continue; }
        const said = indexIn(words(got), url);
        if (!said) continue;
        const packages = await installed(), baseOf = (p: Kept) => p.base ?? repositories.find((r) => r.url === p.from)?.base;
        if (packages.some((p) => isSelectionOf(baseOf(p), url))) {
          await install(packages.map((p) => { if (!isSelectionOf(baseOf(p), url)) return p; const { base: _, ...own } = p; return { ...own, from: url }; }));
        }
        await keep([...repositories.filter((r) => !isSelectionOf(r.base, url)), { url, ...said }]);
        return now();
      }
      return why;
    },
    /** Removes a repository. What was installed from it stays. */
    async remove(url: unknown): Promise<Answer> {
      const repositories = await added(), base = repositories.find((r) => r.url === url)?.base;
      if (base) await install((await installed()).map((p) => (p.from === url ? { ...p, base } : p)));
      await keep(repositories.filter((r) => r.url !== url));
      return now();
    },
    /** Asks every repository for its index again; one that can't be read keeps the one it had. */
    async refresh(): Promise<Answer> {
      await keep(await Promise.all((await added()).map(async ({ url, index, base }): Promise<Added> => {
        const got = await get(url, INDEX_MOST);
        const fresh = got instanceof Uint8Array ? indexIn(words(got), url) : null;
        return fresh ? { url, ...fresh } : { url, index, ...(base ? { base } : {}), failed: true };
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

      await o.store.remove(INCOMING);
      try {
        const names = Object.keys(entry.files);
        if (names.length > 16 || names.some((name) => !/^[a-z][a-z0-9-]*\.(?:json|js)$/.test(name))) return failed('it names a file no package has');
        const got = await Promise.all(names.map((name) => get(new URL(entry.path + name, String(url)).href, FILE_MOST)));
        for (const [i, name] of names.entries()) {
          const file = got[i]!;
          if (!(file instanceof Uint8Array)) return { ok: false, code: 'unreachable', message: file.message };
          await o.store.write(`${INCOMING}${entry.path}${name}`, file);
        }
        await write(`${INCOMING}${INDEX}`, { format: 1, packages: [entry] });
        const [found] = await readIndex({ read: (path) => o.store.read(`${INCOMING}${path}`) }, o.host);
        if (!found || found.unavailable.length) return failed(found?.unavailable[0]?.says ?? 'it can\'t be read');
        await o.store.move(`${INCOMING}${entry.path}`, entry.path);
        await install([...packages.filter((p) => p.id !== id), { ...entry, from: String(url) }].sort((a, b) => (a.id < b.id ? -1 : 1)));
        if (was) await o.store.remove(was.path).catch(() => {});
      } catch (e) { return failed((e as Error).message); } finally { await o.store.remove(INCOMING).catch(() => {}); }
      o.changed([entry.id]);
      return now();
    },
    /** Removes installed source `id`, signed out of first. The library's galleries of it stay. */
    async uninstall(id: unknown): Promise<Answer> {
      const packages = await installed();
      if (typeof id !== 'string' || !packages.some((p) => p.id === id)) return now();
      await o.removing(id);
      await settings.forget(id, await settingsHere(id, packages));
      await install(packages.filter((p) => p.id !== id));
      await o.store.remove(`${FOLDER}/${id}/`).catch(() => {});
      o.changed([id]);
      return now();
    },
    /** The settings of installed source `id`, each with what it stands at. */
    async settings(id: unknown): Promise<Answer> {
      return { ok: true, state: await state(), settings: typeof id === 'string' ? await settings.shown(id, await settingsHere(id)) : [] };
    },
    /** Keeps what the person chose of source `id`'s settings, by setting (settings.ts set). */
    async set(id: unknown, values: unknown): Promise<Answer> {
      const its = await settingsHere(id);
      if (typeof id !== 'string' || !its.length || !values || typeof values !== 'object') return failed('it has no such settings');
      try { if (!await settings.set(id, its, values as Record<string, Json>)) return failed('a setting can\'t stand at that'); } catch (e) { return failed((e as Error).message); }
      o.tuned(id);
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
    const type = got instanceof Uint8Array ? iconType(got) : null;
    return type ? `data:${type};base64,${base64(got as Uint8Array)}` : null;
  }

  let last: Promise<unknown> = Promise.resolve();
  return {
    icon,
    /** What the person chose for setting `setting` of installed source `id`, or its default; undefined where it has none. */
    async setting(id: string, setting: string): Promise<Json | undefined> {
      const found = (await settingsHere(id)).find((s) => s.id === setting && s.kind !== 'secret');
      return found && settings.value(id, found);
    },
    /** The sources installed, as the host runs them. */
    installed: async () => ((await installed()).length ? readIndex(o.store, o.host) : []),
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
