// source-icons.ts — the sources' icons a library card shows on its open button, as 1.3's page kept
// them (app/js/library.js "Source sites": _sourceIconCache, hydrateSourceIcons, _loadSourceIcon,
// _requestSourceIcon, _warmSourceIconCache), outside React: a card reads an icon here
// (useSyncExternalStore), and an icon arriving changes the cards of that source alone.
//
//   - hydrate(): every icon the library keeps (api.icons.all), read when the page starts; the page's
//     first read waits for it, as 1.3's did.
//   - want(source): a source shown with no icon kept: the library's record read (api.icons.get), and
//     whatever runs beside the app asked for one (EXT_FETCH_ICON, with the address of the icon it last
//     gave, if any), each question asked once at a time. The page asks as 1.3's did: whenever a card of
//     that source is drawn without one.
//   - warm(): every source the site map names asked for (the helper answering, again or for the first
//     time).
//   - offered: in the desktop app's window, a source a repository has, installed or not, is asked of the desktop app
//     first (deps.offered: the icon its package names), once, where the library keeps none.
//   - An icon given is kept in the library (api.icons.put) and shown.
// The app states the fact ("I have no icon for this source") and takes what comes back; it never
// makes an icon's address, picks where one comes from, or retries.
//
// A built-in source's icon is the app's own (builtIn: browse.js): want() reads the library's record and, with
// none kept, asks the engine (browse.js icon) once, the first time it is wanted where this window reaches the source;
// where it can't (the website on its own), a kept icon still shows and nothing is asked. The helper is never asked for
// one, nor warm() for it.
//
// Its world is handed in (the page passes the app's): Node tests it as it is.

type IconRecord = { source?: string; url?: string | null; dataUrl?: string; cachedAt?: number };
export type IconDeps = {
  all: () => Promise<IconRecord[]>;
  get: (source: string) => Promise<IconRecord | null | undefined>;
  put: (source: string, rec: IconRecord) => Promise<unknown>;
  request: (msg: Record<string, unknown>, timeout: number) => Promise<{ ok?: boolean; url?: string; dataUrl?: string } | null | undefined>;
  sources: () => string[];
  builtIn: (source: string) => { reachable: boolean } | null;
  icon: (source: string) => Promise<{ bytes: ArrayBuffer | Uint8Array; type: string }>;
  offered?: ((source: string) => Promise<string | null>) | null;
  now?: () => number;
};

const isImage = (rec: { dataUrl?: string } | null | undefined) => /^data:image\//i.test(rec?.dataUrl || '');
function dataUrlOf(bytes: ArrayBuffer | Uint8Array, type: string) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (let i = 0; i < b.length; i += 0x8000) text += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(text)}`;
}

export function createIconStore(deps: IconDeps) {
  const cache = new Map<string, IconRecord>();
  const loading = new Set<string>();
  const pending = new Set<string>();
  const owned = new Map<string, Promise<boolean>>();   // a built-in source's library record read (once): whether one was kept
  const fetched = new Set<string>();   // the sources the engine, or the desktop app, was asked for (each once)
  const listeners = new Set<() => void>();
  let version = 0;
  const publish = () => { version++; for (const listener of [...listeners]) listener(); };

  const keep = (key: string, url: string | null, dataUrl: string | undefined) => {
    const rec = { source: key, url, dataUrl, cachedAt: (deps.now ?? Date.now)() };
    if (!isImage(rec)) return false;
    cache.set(key, rec);
    deps.put(key, rec).catch(() => {});
    publish();
    return true;
  };
  // Whether the desktop app gave the icon of a source its repositories have.
  const offered = async (key: string) => keep(key, null, (await deps.offered?.(key).catch(() => null)) ?? undefined);

  async function load(key: string) {
    if (cache.has(key) || loading.has(key)) return;
    loading.add(key);
    await deps.get(key)
      .then((rec) => {
        if (!rec || !isImage(rec)) return;
        cache.set(key, rec);
        publish();
      })
      .catch(() => {})
      .finally(() => { loading.delete(key); });
  }

  // A built-in source's: the library's record, else the engine's answer the first time it is wanted where this window
  // reaches it (a site's page learns only after it starts that it does).
  function own(key: string, reachable: boolean) {
    if (!owned.has(key)) {
      owned.set(key, deps.get(key).catch(() => null).then((kept) => {
        if (!kept || !isImage(kept)) return false;
        cache.set(key, kept);
        publish();
        return true;
      }));
    }
    if (!reachable || fetched.has(key)) return;
    fetched.add(key);
    owned.get(key)!
      .then(async (had) => {
        if (had || await offered(key)) return;
        const { bytes, type } = await deps.icon(key);
        keep(key, null, dataUrlOf(bytes, type));
      })
      .catch(() => {});
  }

  function request(key: string) {
    if (!key || pending.has(key)) return;
    pending.add(key);
    const known = cache.get(key);
    deps.request({ type: 'EXT_FETCH_ICON', source: key, have: known?.url || null }, 15000)
      .then((r) => {
        if (r?.ok) keep(key, r.url || null, r.dataUrl);
      })
      .catch(() => {})
      .finally(() => { pending.delete(key); });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // Changes each time an icon arrives (for a view that reads several).
    get version() { return version; },
    // A source's icon as a data URL, or '' while none is kept.
    get(source: string | undefined) {
      const rec = cache.get(String(source || ''));
      return rec && isImage(rec) ? rec.dataUrl! : '';
    },
    async hydrate() {
      try {
        for (const rec of await deps.all()) if (rec?.source && isImage(rec)) cache.set(String(rec.source), rec);
      } catch {}
      publish();
    },
    want(source: string | undefined) {
      const key = String(source || '');
      if (!key || this.get(key)) return;
      const builtIn = deps.builtIn(key);
      if (builtIn) return own(key, builtIn.reachable);
      const loaded = load(key);
      if (!deps.offered || fetched.has(key)) return request(key);
      fetched.add(key);
      loaded.then(async () => { if (!cache.has(key) && !await offered(key)) request(key); });
    },
    warm() {
      for (const source of deps.sources()) if (!deps.builtIn(source)) request(source);
    },
  };
}

export type IconStore = ReturnType<typeof createIconStore>;
