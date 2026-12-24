// kit.ts — the runner page's installed sources (../host.ts, ../reading.ts, ../downloads.ts, answering in ../today.ts's
// shapes) over stand-ins: the main process's surface, each frame served in this same process (as the library's own
// tests serve one), each request answered on the test's clock; and the app's library, each gallery's metadata by its
// id, its pages by number (each its key and picture), what was told to every page and said on the jobs channel.
import { afterEach } from 'node:test';
import { serve } from '../../sources/frame/serve.ts';
import type { Port } from '../../sources/frame/wire.ts';
import { initFor } from '../../sources/running.ts';
import { VirtualClock } from '../../sources/testing/clock.ts';
import { png } from '../../sources/tests/kit.ts';
import type { Handles, Json, Manifest, Open } from '../../sources/types.ts';
import type { Draw } from '../arrange.ts';
import type { Asked, Listed, PageAnswer, Surface } from '../desktop.ts';
import type { News } from '../downloads.ts';
import { Installed } from '../host.ts';
import { Reading, type Library } from '../reading.ts';
import { reply } from '../today.ts';

const ports: { close(): void }[] = [];
afterEach(() => { for (const port of ports.splice(0)) port.close(); });

export const json = (h: Handles, path: string) => h.fetch(`https://api.example.org/${path}`, { as: 'json' }).then((a) => a.json);

export interface Request extends Asked { ask: number; at: number }
// The stand-in site's answers by default: a picture by its .png, else JSON by its path.
function bodyOf(url: string): unknown {
  const path = url.replace(/^https:\/\/[^/]+\//, '');
  return path.endsWith('.png') ? null
    : path.startsWith('list/') ? [{ ref: 'a', title: 'A', cover: 'https://img.cdn.example.net/a.png' }, { ref: 'b', title: { en: 'B' } }]
    : path.startsWith('details/') ? { counts: { pages: path.endsWith('a') ? 10 : 20 }, tags: [{ kind: 'tag', name: 'x' }] }
    : path.startsWith('search') ? [{ ref: 's', title: 'S' }] : {};
}
// (`copies`: every key a gallery's pages are stored under, as the library keeps a page under each key it was stored as
// until pruned; `shelves` the latest by number.)
export function libraryOf() {
  const metas = new Map<string, Record<string, unknown>>(), shelves = new Map<string, Map<number, { key: string; image: Blob }>>();
  const copies = new Map<string, Set<string>>();
  const told: unknown[] = [], said: News[] = [], kept: string[] = [];
  const library: Library = {
    galleries: {
      findSource: async (refs, source) => [...metas].filter(([, m]) => m.source === source && refs.includes(String(m.sourceId))).map(([gid, m]) => ({ ref: String(m.sourceId), gid })),
      keep: async (gid) => { kept.push(gid); },
      mutate: async (gid, patch) => { if (metas.has(gid)) metas.set(gid, { ...metas.get(gid), ...patch }); },
    },
    meta: { get: async (gid) => metas.get(gid) ?? null },
    pages: {
      list: async (gid) => [...(shelves.get(gid)?.keys() ?? [])].map((pageNum) => ({ pageNum })),
      // (a gallery the library doesn't hold, deleted meanwhile, refuses it)
      put: async (gid, n, image, o) => {
        if (!metas.has(gid)) throw Object.assign(new Error(`gallery ${gid} is not in the library`), { code: 'not-found' });
        shelves.set(gid, (shelves.get(gid) ?? new Map()).set(n, { key: o.key, image }));
        copies.set(gid, (copies.get(gid) ?? new Set()).add(o.key));
      },
      prune: async (gid, keep) => {
        for (const key of copies.get(gid) ?? []) if (!keep.includes(key)) copies.get(gid)!.delete(key);
        for (const [n, page] of shelves.get(gid) ?? []) if (!keep.includes(page.key)) shelves.get(gid)!.delete(n);
      },
    },
  };
  return { library, metas, shelves, copies, told, said, kept };
}

/**
 * The installed sources over a stand-in surface. `body(url)`: a request's answer (JSON, or null for a picture), by
 * default bodyOf's; `status(url)`: its status where not 200; `hold(url)`: a promise its answer waits for, the clock held
 * meanwhile. A picture's answer says its length, and its body comes in two halves, each heard. `draw`: where a picture
 * is put back together (none: the app's worker, which Node hasn't). `bytes(url)`: a file's own. `secret(id, setting)`: the key the main process keeps;
 * `signedIn(id)`: whether it keeps a sign-in to the source.
 */
export function standIn(o: { manifests: Manifest[]; opens: Record<string, Open>; listed?: Partial<Listed>[]; body?: (url: string) => unknown;
  status?: (url: string) => number | undefined; hold?: (url: string) => Promise<void> | undefined;
  page?: (id: string, name: string, route: string, value: unknown) => Promise<PageAnswer>; draw?: Draw;
  bytes?: (url: string) => Uint8Array | undefined;
  secret?: (id: string, setting: string) => string | null; setting?: (id: string, setting: string) => Json | null; choose?: (id: string, setting: string, value: Json) => boolean; signedIn?: (id: string) => boolean | null }) {
  const clock = new VirtualClock(1_000_000);
  const sent: Request[] = [], stopped: number[] = [], opened: string[] = [], closed: number[] = [];
  const frames = new Map<number, Port>();
  const body = o.body ?? bodyOf;
  const bytesOf = (url: string) => { const own = o.bytes?.(url); if (own) return own.slice().buffer as ArrayBuffer; const b = body(url); return (b !== null ? new TextEncoder().encode(JSON.stringify(b)) : png()).slice().buffer as ArrayBuffer; };
  let seq = 0;
  const surface: Surface = {
    list: async () => o.manifests.map((m, i) => ({ id: m.id, version: '1', name: m.name, manifest: m, unavailable: [], without: [], ...o.listed?.[i] })),
    async open(id) {
      const m = o.manifests.find((x) => x.id === id)!;
      const frame = ++seq, { port1, port2 } = new MessageChannel(), turns = new MessageChannel();
      const later: (() => void)[] = [];
      turns.port1.onmessage = () => later.shift()?.();
      serve(port2 as unknown as Port, o.opens[id]!, initFor(m, { clock }), { later: (run) => { later.push(run); turns.port2.postMessage(0); } });
      ports.push(port1, port2, turns.port1, turns.port2);
      frames.set(frame, port1 as unknown as Port);
      opened.push(id);
      return frame;
    },
    async close(frame) { closed.push(frame); },
    async pass() { return { ok: true, value: null }; },
    async send(_id, request, ask) {
      sent.push({ ...request, ask, at: clock.now() });
      const waiting = o.hold?.(request.url);
      if (waiting) await clock.during(waiting);
      const headers: Record<string, string> = body(request.url) === null ? { 'content-type': 'image/png', 'content-length': String(png().length) } : { 'content-type': 'application/json' };
      return { status: o.status?.(request.url) ?? 200, url: request.url, headers };
    },
    async read(ask, _most, progress) {
      const bytes = bytesOf(sent.find((r) => r.ask === ask)!.url);
      progress?.(Math.floor(bytes.byteLength / 2));
      progress?.(bytes.byteLength);
      return { bytes };
    },
    async stop(ask) { stopped.push(ask); },
    page: async (id, name, route, value) => o.page ? o.page(id, name, route, value) : { ok: true, value: null },
    secret: async (id, setting) => o.secret?.(id, setting) ?? null,
    setting: async (id, setting) => o.setting?.(id, setting) ?? null,
    choose: async (id, setting, value) => o.choose?.(id, setting, value) ?? false,
    signedIn: async (id) => (o.signedIn ? o.signedIn(id) : false),
  };
  const installed = new Installed({ surface, port: async (frame) => frames.get(frame)!, clock, ...(o.draw ? { draw: o.draw } : {}) });
  const lib = libraryOf();
  const reading = new Reading({ installed, library: lib.library, signal: (event) => lib.told.push(event), publish: (news) => { lib.said.push(news); } });
  return { installed, reading, clock, sent, stopped, opened, closed, ...lib, ask: (source: string | null, call: string, ...args: unknown[]) => reply(reading, source, call, args) };
}
export const paths = (sent: Request[]) => sent.map((r) => r.url.replace(/^https:\/\/[^/]+\//, ''));
// (A call kept in flight, so the source isn't closed between the test's calls and the clock moves only as they ask.)
export function busy(k: ReturnType<typeof standIn>) {
  let done = () => {};
  void k.installed.use('example', () => new Promise<void>((resolve) => { done = resolve; }));
  return () => done();
}
export const soon = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); };
