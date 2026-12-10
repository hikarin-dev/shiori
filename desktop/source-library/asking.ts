// asking.ts — the installed sources as every page of the app asks them: the app's windows through the main process
// (preload.cjs `shioriDesktop.installed`), any other page of the library over its connection (server.js), each call
// handed to the one runner page that runs them all (src/installed/runner.ts), so every window shares one instance of
// each source and its pace. The runner page is opened when first needed; with no installed source that runs here,
// the list is empty and it isn't opened for it.
//
// The app's windows' calls (each refused to any other page):
//   'installed:sources' ()                   → Reply: the sources as Browse lists them (src/installed/today.ts)
//   'installed:call' (source, call, args)    → Reply: one call of one (`source` null: of all of them)
// The runner page's side: 'installed:ask' (n, source, call, args) sent to it, 'installed:answered' (n, Reply) back.
// A call may take minutes at a source's pace, and a cover's answer is bytes: an answer comes as its own message.
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import type { Reply } from '../../src/installed/today.ts';

/** The longest a call is waited for: past it, the runner page is taken to have lost it. */
const LONGEST = 10 * 60_000;

export interface Asking {
  sources(): Promise<Reply>;
  call(source: unknown, call: unknown, args: unknown): Promise<Reply>;
}

export function askingInstalled(o: {
  ipc: Pick<IpcMain, 'handle' | 'on'>;
  /** Whether a call comes from one of the app's own pages. */
  fromApp(event: IpcMainInvokeEvent): boolean;
  /** The runner page, opened if it isn't; null where it can't be. */
  runner(): Promise<WebContents | null>;
  /** Whether an installed source runs here. */
  any(): Promise<boolean>;
}): Asking {
  let seq = 0;
  const waiting = new Map<number, { contents: WebContents; settle(reply: Reply): void }>();
  const watched = new WeakSet<WebContents>();
  const failed = (message: string): Reply => ({ ok: false, code: 'unavailable', message });
  // A runner page that goes (closed, crashed, reloaded) takes its calls with it.
  const gone = (contents: WebContents) => {
    for (const [n, w] of waiting) if (w.contents === contents) { waiting.delete(n); w.settle(failed('the installed sources stopped')); }
  };

  async function ask(source: string | null, call: string, args: unknown[]): Promise<Reply> {
    const contents = await o.runner();
    if (!contents) return failed('the installed sources can\'t run now');
    if (!watched.has(contents)) {
      watched.add(contents);
      contents.once('destroyed', () => gone(contents));
      contents.on('render-process-gone', () => gone(contents));
      contents.on('did-navigate', () => gone(contents));
    }
    return new Promise((resolve) => {
      const n = ++seq;
      const timer = setTimeout(() => { waiting.delete(n); resolve(failed('no answer')); }, LONGEST);
      waiting.set(n, { contents, settle: (reply) => { clearTimeout(timer); resolve(reply); } });
      contents.send('installed:ask', n, source, call, args);
    });
  }
  o.ipc.on('installed:answered', (event, n: number, reply: Reply) => {
    const w = waiting.get(n);
    if (!w || w.contents !== event.sender) return;
    waiting.delete(n);
    w.settle(reply);
  });

  const asking: Asking = {
    sources: async () => ((await o.any()) ? ask(null, 'sources', []) : { ok: true, value: [] }),
    call: (source, call, args) => (typeof call === 'string' && (source === null || typeof source === 'string') && Array.isArray(args)
      ? ask(source, call, args) : Promise.resolve({ ok: false, code: 'not-found', message: 'no such call' })),
  };
  const handle = (channel: string, answer: (...args: unknown[]) => Promise<Reply>) => {
    o.ipc.handle(channel, (event, ...args) => {
      if (!o.fromApp(event)) throw new Error('not available');
      return answer(...args);
    });
  };
  handle('installed:sources', () => asking.sources());
  handle('installed:call', (source, call, args) => asking.call(source, call, args));
  return asking;
}
