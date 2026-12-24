// surface.ts — what the runner page asks of the main process for the installed sources, and only the runner page:
// the sources and what each can't do here (packages.ts); a port to a source's frame, opened in the wall (wall.ts)
// with the frame's boot script and the source's own script already in it, and closing it; and a request sent by
// the sender (sender.ts), its answer's body read as it comes; and an exchange with one of a source's site pages
// (site-pages.ts), for a source whose frame is open. What a page opened or sent goes with it when it navigates,
// crashes or closes, and a source's site pages close once no frame of it is open.
//
// The calls (preload.cjs `shioriDesktop.sources`), each refused to any page but the runner's:
//   'sources:list' ()                 → Installed[] without their scripts (source.js, page.js)
//   'sources:open' (id)               → a frame's number. The port comes first, as the message 'sources:port'
//                                       (the frame's number, the port), which the preload posts on the window
//   'sources:close' (frame)
//   'sources:send' (id, Asked, ask)   → { status, url, headers }: the answer's head (the gate's Incoming). `ask` is the
//                                       page's own number for the request, so it can be stopped as soon as it is sent
//   'sources:read' (ask, most)        → { bytes } | { over: true } | { failed }; 'sources:progress' (ask, received) meanwhile
//   'sources:stop' (ask)
//   'sources:page' (id, name, route, value) → { ok: true, value } | { ok: false, code, message, status? } (site-pages.ts
//                                       PageAnswer). Its turn at the source's pace is the runner page's to take first.
//   'sources:pass' (id, name)         → the same, once the page that earns a pass has loaded clear of the site's check
//   'sources:secret' (id, setting)    → the key the person entered for the source's sign-in (`auth.key`, its `setting`),
//                                       or null: for the gate to attach where the manifest says (L1.4), and for nothing
//                                       else. Kept where the host keeps keys (`secret`: keys.ts); none where it keeps none.
//   'sources:setting' (id, setting)   → what the person chose for the source's setting, or null where it stands at its default
//   'sources:choose' (id, setting, value) → keeps `value` as what the person chose for it, as Settings does: whether it could
//   'sources:signed-in' (id)          → whether a sign-in to the source is kept here (a key, pasted cookies, or the
//                                       session its window set: sessions.ts storedSignIn), whether or not its site
//                                       names the account. False where the host keeps none.
// And one message to it, 'sources:signed' (id): source `id` was signed in to or out of (source-sign-in.js), so the
// runner page lets go of what it had through the session before; its site pages are closed here first. And 'sources:changed'
// (ids): those sources were installed, updated or removed (repositories.ts), so it closes the ones it has open.
import type { IpcMain, IpcMainInvokeEvent, MessagePortMain, WebContents } from 'electron';
import type { Incoming } from '../../src/sources/gate.ts';
import { declaredHosts } from '../../src/sources/hosts.ts';
import { realClock } from '../../src/sources/clock.ts';
import { initFor } from '../../src/sources/running.ts';
import type { Json, Manifest } from '../../src/sources/types.ts';
import type { Installed } from './packages.ts';
import { sender, type SenderNet, type SourceSender } from './sender.ts';
import type { SitePages } from './site-pages.ts';
import type { Opened, Wall } from './wall.ts';

/** An answer whose body no one reads is let go after this long: the gate gives no request longer. */
const UNREAD = 60_000;

interface Asked { incoming: Incoming | null; stop: AbortController; unread?: ReturnType<typeof setTimeout> }
interface Frame { opened: Opened; id: string }
interface Asker { frames: Map<number, Frame>; asks: Map<number, Asked> }

export function sourceLibrary(o: {
  ipc: Pick<IpcMain, 'handle'>;
  /** Whether `contents` is the runner page's. */
  isRunner(contents: WebContents): boolean;
  /** The installed sources, read afresh. */
  installed(): Promise<Installed[]>;
  /** The frame's boot script. */
  boot(): Promise<string>;
  /** The wall, made when a frame is first opened. */
  wall(): Wall;
  network(): SenderNet;
  /** The sources' site pages, made when one is first asked. */
  pages(): SitePages;
  /** The app's own name and version, for a request sent as the app's. */
  client: string;
  /** The key kept for source `id`'s secret setting `setting`, where the host keeps keys. */
  secret?(id: string, setting: string): Promise<string | undefined>;
  /** What the person chose for source `id`'s setting, where the host lets them choose. */
  setting?(id: string, setting: string): Promise<Json | undefined>;
  /** Keeps `value` as that. Whether it could. */
  choose?(id: string, setting: string, value: Json): Promise<boolean>;
  /** Whether a sign-in to source `id` (of manifest `m`) is kept, where the host keeps sign-ins. */
  signedIn?(id: string, m: Manifest): Promise<boolean>;
}): { signed(id: string): void; changed(ids: string[]): void } {
  let known: Promise<Installed[]> | null = null;
  const runnable = async (id: unknown) => (await (known ??= o.installed())).find((p) => p.id === id && p.script !== undefined && p.manifest);
  let sending: SourceSender | null = null;
  const send = () => (sending ??= sender({ ...o.network(), client: o.client,
    hostsOf: async (id) => { const p = await runnable(id); return p ? declaredHosts(p.manifest!.hosts) : null; } }));

  let walled: Wall | null = null;
  let paging: SitePages | null = null;

  let seq = 0;
  const askers = new Map<WebContents, Asker>();
  const opens = (asker: Asker, id: unknown) => [...asker.frames.values()].some((frame) => frame.id === id);
  // A source's pages are closed with the last of its frames.
  const closed = (id: string) => { if (paging && ![...askers.values()].some((asker) => opens(asker, id))) paging.close(id); };
  const end = (contents: WebContents) => {
    const asker = askers.get(contents);
    askers.delete(contents);
    for (const frame of asker?.frames.values() ?? []) frame.opened.close();
    for (const id of new Set([...asker?.frames.values() ?? []].map((frame) => frame.id))) closed(id);
    for (const ask of asker?.asks.values() ?? []) { clearTimeout(ask.unread); ask.stop.abort(); }
  };
  const askerOf = (contents: WebContents): Asker => {
    let asker = askers.get(contents);
    if (!asker) {
      askers.set(contents, asker = { frames: new Map(), asks: new Map() });
      contents.once('destroyed', () => end(contents));
      contents.on('render-process-gone', () => end(contents));
      contents.on('did-navigate', () => end(contents));
    }
    return asker;
  };
  const handle = (channel: string, answer: (asker: Asker, contents: WebContents, ...args: unknown[]) => unknown) => {
    o.ipc.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!o.isRunner(event.sender) || !event.senderFrame || event.senderFrame.parent) throw new Error('not available');
      return answer(askerOf(event.sender), event.sender, ...args);
    });
  };

  handle('sources:list', async () => (await (known = o.installed())).map(({ script: _script, page: _page, ...listed }) => listed));

  handle('sources:open', async (asker, contents, id) => {
    const p = await runnable(id);
    if (!p) throw new Error(`"${String(id)}" is no source that runs here`);
    const opened = await (walled ??= o.wall()).open({ boot: await o.boot(), source: p.script!, init: initFor(p.manifest!, { clock: realClock }) });
    if (askers.get(contents) !== asker) { opened.close(); throw new Error('the page that asked is gone'); }
    const frame = ++seq;
    asker.frames.set(frame, { opened, id: p.id });
    contents.postMessage('sources:port', frame, [opened.port as MessagePortMain]);
    return frame;
  });
  handle('sources:close', (asker, _contents, frame) => {
    const was = asker.frames.get(frame as number);
    asker.frames.delete(frame as number);
    if (!was) return;
    was.opened.close();
    closed(was.id);
  });

  // The page, its function and its routes are the installed package's, by the source's id and the page's name.
  handle('sources:page', async (asker, _contents, id, name, route, value) => {
    const p = await runnable(id);
    if (!p || !opens(asker, id)) throw new Error(`"${String(id)}" is no source open here`);
    return (paging ??= o.pages()).ask({ id: p.id, manifest: p.manifest!, page: p.page }, String(name), route, value);
  });

  handle('sources:pass', async (asker, _contents, id, name) => {
    const p = await runnable(id);
    if (!p || !opens(asker, id)) throw new Error(`"${String(id)}" is no source open here`);
    return (paging ??= o.pages()).pass({ id: p.id, manifest: p.manifest! }, String(name));
  });

  // Only a sign-in's key, of a source that runs here.
  handle('sources:secret', async (_asker, _contents, id, setting) => {
    const p = await runnable(id);
    const key = p?.manifest!.auth?.kind === 'key' ? p.manifest!.auth.key : undefined;
    if (!p || !o.secret || !key || key.setting !== setting) return null;
    return (await o.secret(p.id, key.setting)) ?? null;
  });

  handle('sources:setting', async (_asker, _contents, id, setting) => {
    const p = await runnable(id);
    return (p && await o.setting?.(p.id, String(setting))) ?? null;
  });

  handle('sources:choose', async (_asker, _contents, id, setting, value) => {
    const p = await runnable(id);
    return !!p && !!await o.choose?.(p.id, String(setting), value as Json);
  });

  handle('sources:signed-in', async (_asker, _contents, id) => {
    const p = await runnable(id);
    return !!p && !!o.signedIn && await o.signedIn(p.id, p.manifest!);
  });

  handle('sources:send', async (asker, _contents, id, asked, ask) => {
    if (!Number.isSafeInteger(ask) || (ask as number) < 1 || asker.asks.has(ask as number)) throw new Error('a request needs a number of its own');
    const mine: Asked = { incoming: null, stop: new AbortController() };
    asker.asks.set(ask as number, mine);
    try {
      mine.incoming = await send().send(String(id), asked, mine.stop.signal);
      mine.stop.signal.throwIfAborted();
    } catch (e) {
      if (asker.asks.get(ask as number) === mine) asker.asks.delete(ask as number);
      throw e;
    }
    mine.unread = setTimeout(() => { asker.asks.delete(ask as number); mine.stop.abort(); }, UNREAD);
    return { status: mine.incoming.status, url: mine.incoming.url, headers: mine.incoming.headers };
  });
  handle('sources:read', async (asker, contents, ask, most) => {
    const asked = asker.asks.get(ask as number);
    if (!asked?.incoming || typeof most !== 'number') return { failed: 'there is no such answer to read' };
    clearTimeout(asked.unread);
    try {
      return { bytes: await asked.incoming.read(most, (received) => { if (!contents.isDestroyed()) contents.send('sources:progress', ask, received); }) };
    } catch (e) {
      return e instanceof RangeError ? { over: true } : { failed: (e as Error).message };
    } finally { asker.asks.delete(ask as number); }
  });
  handle('sources:stop', (asker, _contents, ask) => {
    const asked = asker.asks.get(ask as number);
    asker.asks.delete(ask as number);
    if (asked) { clearTimeout(asked.unread); asked.stop.abort(); }
  });

  return {
    // Source `id`'s session changed: its site pages, opened on the session before, are closed, and each runner page
    // with a frame of it is told.
    signed(id) {
      paging?.close(id);
      for (const [contents, asker] of askers) if (opens(asker, id) && !contents.isDestroyed()) contents.send('sources:signed', id);
    },
    // Sources `ids` were installed, updated or removed: the list is read afresh, their site pages are closed, and every
    // runner page is told, to let go of the ones it has open.
    changed(ids) {
      known = null;
      for (const id of ids) paging?.close(id);
      for (const contents of askers.keys()) if (!contents.isDestroyed()) contents.send('sources:changed', ids);
    },
  };
}
