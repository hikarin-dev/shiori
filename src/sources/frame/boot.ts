// frame/boot.ts — the first script in a source's frame (calls.md, What the frame offers). It takes away
// everything a source isn't offered, before the source's own script runs, and then serves the port it is sent.
// Each host packs this file into the frame's page as it is. It names nothing of a host's.
import type { Open } from '../types.ts';
import { serve } from './serve.ts';
import type { Init, Port } from './wire.ts';

const root = globalThis as unknown as Record<string, unknown>;

// What the frame keeps for itself: a turn of the event loop, and the world's clock.
const turns: (() => void)[] = [];
const own = new MessageChannel();
own.port1.onmessage = () => turns.shift()?.();
const later = (run: () => void) => { turns.push(run); own.port2.postMessage(0); };

// Every way out, every way to wait and every place to keep something. A source that reaches for one finds
// nothing there, in every host alike.
const GONE = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'RTCPeerConnection',
  'webkitRTCPeerConnection', 'RTCDataChannel', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame',
  'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'scheduler', 'localStorage', 'sessionStorage', 'indexedDB',
  'caches', 'cookieStore', 'Worker', 'SharedWorker', 'BroadcastChannel', 'OffscreenCanvas', 'createImageBitmap', 'Image', 'Audio',
  'open', 'Notification', 'importScripts', 'showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'];
for (const name of GONE) {
  try { Object.defineProperty(root, name, { value: undefined, writable: false, configurable: false }); } catch { /* not there to take */ }
}
const strip = (of: unknown, names: string[]) => {
  for (const name of names) try { Object.defineProperty(of, name, { value: undefined, writable: false, configurable: false }); } catch { /* not there to take */ }
};
const proto = (name: string) => (root[name] as { prototype?: unknown } | undefined)?.prototype;
strip(proto('Navigator'), ['sendBeacon', 'serviceWorker', 'storage', 'locks', 'credentials', 'clipboard', 'mediaDevices', 'connection']);
strip(proto('HTMLCanvasElement'), ['getContext', 'toBlob', 'toDataURL', 'transferControlToOffscreen']);
strip(proto('Document'), ['cookie']);

// The frame's clock. A library on a clock of its own sends its time with each message, and `Date` follows it.
let pinned: number | null = null;
const World = Date;
class FrameDate extends World {
  constructor(...given: unknown[]) {
    if (given.length || pinned === null) super(...(given as []));
    else super(pinned);
  }
  static override now() { return pinned ?? World.now(); }
}
root.Date = FrameDate;

addEventListener('message', function first(event: MessageEvent) {
  const init = event.data as Init | null;
  const port = event.ports[0];
  if (!init || init.shioriSource !== 1 || !port) return;
  removeEventListener('message', first);
  if (init.now !== undefined) pinned = init.now;
  // The source's script ran after this one and left its `open` here.
  serve(port as unknown as Port, root.source as Open, init, { later, setNow: (ms) => { pinned = ms; } });
});
