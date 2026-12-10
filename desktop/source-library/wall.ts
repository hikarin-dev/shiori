// wall.ts — the wall around an installed source's code (host.md, The wall; H4). Each source's frame is in a
// hidden window of its own, on an origin of its own, on a session that is neither the app's nor the one the
// sources' requests use, kept in memory, with its network shut by four settings:
//   1. every request is cancelled but for the relay page's own files, which come from no network: this session
//      serves them from the built site itself;
//   2. a proxy that leads nowhere, loopback included, so a connection that isn't a request has nowhere to go;
//   3. WebRTC kept to that proxy;
//   4. no frame navigates away, no window opens.
// And one for the whole app, as no session can refuse it: no page looks a name up because a hint asked it to (a
// name looked up goes to whoever answers for it, and can carry anything).
// The frames' content policy (src/sources/frame/keeper.ts) is a second layer, which also names what a source tried.
//
// The window's page is the relay (src/sources/frame/relay.ts, built into the site's source-frame/): it opens the
// keeper and the source's frame in it, and hands the one port back through the preload beside it
// (source-relay-preload.cjs), which the source's frame never has. A source that hangs is closed with its window,
// alone: every window has an origin of its own, and so a process of its own.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserWindow, MessagePortMain, Session, WebContents } from 'electron';
import type { Init } from '../../src/sources/frame/wire.ts';

/** The relay's scheme, privileged as the web's own are (main.js registers it with the app's, before the app is ready). */
export const WALL = { scheme: 'shiori-wall', privileges: { standard: true, secure: true } } as const;
/** The app's part, on its command line before it is ready (`app.commandLine.appendSwitch(...NO_HINTS)`). */
export const NO_HINTS = ['blink-settings', 'dnsPrefetchingEnabled=false'] as const;
const FILES: Record<string, string> = { '/relay.html': 'text/html; charset=utf-8', '/relay.js': 'text/javascript; charset=utf-8' };
/** Where every connection the session would make goes, and goes no further. */
const DEAD_END = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' } as const;
const OPENING = 15_000;

/** Whether `address` is one of the relay's own files. */
export const ownFile = (address: string): boolean => {
  try { const url = new URL(address); return url.protocol === `${WALL.scheme}:` && url.pathname in FILES; } catch { return false; }
};

/** The relay's files, from `dir` (the built site's source-frame/), for a session's handler of the relay's scheme. */
export const relayFiles = (dir: string) => async (request: Request): Promise<Response> => {
  const { pathname } = new URL(request.url);
  const type = FILES[pathname];
  return type ? new Response(await readFile(join(dir, pathname.slice(1))), { headers: { 'content-type': type } }) : new Response(null, { status: 404 });
};

/** The session's part of the wall: settings 1 and 2, and nothing granted or downloaded. */
export async function shutSession(session: Session, own: (address: string) => boolean): Promise<void> {
  session.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !own(details.url) }));
  await session.setProxy(DEAD_END);
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.setPermissionCheckHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  session.setSpellCheckerEnabled(false);
}

/** The window's part: settings 3 and 4. A frame may load only the text it was made from. */
export function guard(contents: WebContents): void {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', (event) => { if (event.url !== 'about:srcdoc') event.preventDefault(); });
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

export interface Opened {
  /** The library's side of the one port to the source's frame. */
  port: MessagePortMain;
  /** The window's page (for a test of the wall). */
  contents: WebContents;
  close(): void;
}
export interface Wall { open(what: { boot: string; source: string; init: Init }): Promise<Opened> }

/**
 * The wall over `session` (made for it alone), its windows made with `BrowserWindow`, the relay's files from `dir`,
 * and `preload` the relay's preload.
 */
export function wall(o: { session: Session; BrowserWindow: typeof BrowserWindow; dir: string; preload: string }): Wall {
  let shut: Promise<void> | null = null;
  const ready = () => {
    o.session.protocol.handle(WALL.scheme, relayFiles(o.dir));
    return shutSession(o.session, ownFile);
  };
  let windows = 0;
  return {
    async open({ boot, source, init }) {
      await (shut ??= ready());
      const win = new o.BrowserWindow({ show: false, webPreferences: {
        session: o.session, preload: o.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
        webviewTag: false, spellcheck: false, disableDialogs: true, backgroundThrottling: false, navigateOnDragDrop: false,
      } });
      const contents = win.webContents;
      guard(contents);
      const close = () => { if (!win.isDestroyed()) win.destroy(); };
      contents.on('render-process-gone', close);
      try {
        let late: ReturnType<typeof setTimeout> | undefined;
        const port = new Promise<MessagePortMain>((resolve, reject) => {
          late = setTimeout(() => reject(new Error('the source\'s frame didn\'t open')), OPENING);
          contents.ipc.once('wall:port', (event) => resolve(event.ports[0]!));
          contents.ipc.once('wall:failed', () => reject(new Error('the source\'s frame didn\'t open')));
        });
        port.catch(() => {}).finally(() => clearTimeout(late));
        await win.loadURL(`${WALL.scheme}://frame${++windows}/relay.html`);
        contents.send('wall:open', { boot, source, init });
        return { port: await port, contents, close };
      } catch (e) {
        close();
        throw e;
      }
    },
  };
}
