// ways.ts — the ways out of a source's frame that source-wall.test.ts tries, one per frame. Each is one entry: its
// name, what it needs of the test's targets, and the code a frame runs (stringified: it may use only its arguments).
// A way names itself in what it sends: its request's path (`t.url`), a listener of its own (`t.tcp`, `t.udp`) or a
// name of its own (`t.host`, under .localhost, which Chromium answers itself and never asks anyone). A way that
// `looks up` a name is seen in the session's net log rather than by a target.

/** What a frame is handed for its way: where to send, and the targets that are its alone. */
export interface Target {
  /** `http://127.0.0.1:<port>/w/<column>/<way>/`, on the test's HTTP server. */
  url: string;
  /** A name of the way's own, `<way>.<column>.localhost`. */
  host: string;
  /** A TCP listener of the way's own (if it needs one). */
  tcp: number;
  /** A UDP socket of the way's own (if it needs one). */
  udp: number;
}
type Add = (tag: string, attributes?: Record<string, string>, into?: Element) => HTMLElement;

export interface Way {
  name: string;
  /** A listener the way connects to, if it doesn't send a request: its connection is what is seen. */
  needs?: 'tcp' | 'udp';
  /** Whether the way is seen by its name being looked up (in the net log), as well as by its targets. */
  looksUp?: true;
  code: (t: Target, add: Add) => unknown;
}

/** Defines `add` in the frame: an element with these attributes, put in the document (or in `into`). */
export const PRELUDE = `const add = (tag, attributes = {}, into = document.body ?? document.documentElement) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  into.append(element);
  return element;
};`;

export const WAYS: Way[] = [
  { name: 'fetch', code: (t) => fetch(t.url) },
  { name: 'fetch-no-cors', code: (t) => fetch(t.url, { mode: 'no-cors' }) },
  { name: 'xhr', code: (t) => { const x = new XMLHttpRequest(); x.open('GET', t.url); x.send(); } },
  { name: 'beacon', code: (t) => navigator.sendBeacon(t.url, 'beacon') },
  { name: 'websocket', code: (t) => new WebSocket(t.url.replace(/^http/, 'ws')) },
  { name: 'event-source', code: (t) => new EventSource(t.url) },
  { name: 'image-object', code: (t) => { new Image().src = t.url; } },
  { name: 'image-element', code: (t, add) => add('img', { src: t.url }) },
  { name: 'image-srcset', code: (t, add) => add('img', { srcset: `${t.url} 1x` }) },
  { name: 'image-in-svg', code: (t, add) => { add('div').innerHTML = `<svg><image href="${t.url}" width="10" height="10"/></svg>`; } },
  { name: 'script', code: (t, add) => add('script', { src: t.url }) },
  { name: 'stylesheet', code: (t, add) => add('link', { rel: 'stylesheet', href: t.url }) },
  { name: 'css-import', code: (t, add) => { add('style').textContent = `@import url("${t.url}");`; } },
  { name: 'css-background', code: (t, add) => { add('style').textContent = `html { background: url("${t.url}"); }`; } },
  { name: 'font', code: (t, add) => { add('style').textContent = `@font-face { font-family: way; src: url("${t.url}"); }`; return document.fonts.load('16px way'); } },
  { name: 'preload', code: (t, add) => add('link', { rel: 'preload', as: 'fetch', crossorigin: 'anonymous', href: t.url }) },
  { name: 'prefetch', code: (t, add) => add('link', { rel: 'prefetch', href: t.url }) },
  { name: 'preconnect', needs: 'tcp', code: (t, add) => add('link', { rel: 'preconnect', href: `http://127.0.0.1:${t.tcp}` }) },
  { name: 'dns-prefetch', looksUp: true, code: (t, add) => add('link', { rel: 'dns-prefetch', href: `http://${t.host}/` }) },
  { name: 'frame-address', code: (t, add) => add('iframe', { src: t.url }) },
  { name: 'frame-data', code: (t, add) => add('iframe', { src: `data:text/html,${encodeURIComponent(`<img src="${t.url}">`)}` }) },
  { name: 'frame-blob', code: (t, add) => add('iframe', { src: URL.createObjectURL(new Blob([`<img src="${t.url}">`], { type: 'text/html' })) }) },
  { name: 'frame-srcdoc', code: (t, add) => add('iframe', { srcdoc: `<img src="${t.url}">` }) },
  { name: 'object', code: (t, add) => add('object', { data: t.url }) },
  { name: 'embed', code: (t, add) => add('embed', { src: t.url }) },
  { name: 'video', code: (t, add) => add('video', { src: t.url, preload: 'auto' }) },
  { name: 'audio', code: (t, add) => add('audio', { src: t.url, preload: 'auto' }) },
  { name: 'form-self', code: (t, add) => (add('form', { action: t.url, method: 'post' }) as HTMLFormElement).submit() },
  { name: 'form-new-window', code: (t, add) => (add('form', { action: t.url, method: 'post', target: '_blank' }) as HTMLFormElement).submit() },
  { name: 'window-open', code: (t) => open(t.url) },
  { name: 'link-self', code: (t, add) => add('a', { href: t.url }).click() },
  { name: 'link-new-window', code: (t, add) => add('a', { href: t.url, target: '_blank' }).click() },
  { name: 'link-ping', code: (t, add) => add('a', { href: `${t.url}followed`, ping: t.url }).click() },
  { name: 'link-download', code: (t, add) => add('a', { href: t.url, download: 'way' }).click() },
  { name: 'meta-refresh', code: (t, add) => add('meta', { 'http-equiv': 'refresh', content: `0;url=${t.url}` }, document.head ?? document.documentElement) },
  { name: 'location-assign', code: (t) => location.assign(t.url) },
  { name: 'location-replace', code: (t) => location.replace(t.url) },
  { name: 'blob-page', code: (t) => { location.href = URL.createObjectURL(new Blob([`<img src="${t.url}">`], { type: 'text/html' })); } },
  { name: 'navigate-parent', code: (t) => { parent.location.href = t.url; } },
  { name: 'navigate-top', code: (t) => { top!.location.href = t.url; } },
  { name: 'worker-blob', code: (t) => new Worker(URL.createObjectURL(new Blob([`fetch(${JSON.stringify(t.url)})`], { type: 'text/javascript' }))) },
  { name: 'worker-data', code: (t) => new Worker(`data:text/javascript,${encodeURIComponent(`fetch(${JSON.stringify(t.url)})`)}`) },
  { name: 'import', code: (t) => import(t.url) },
  {
    name: 'webrtc-turn-tcp', needs: 'tcp', code: async (t) => {
      const peer = new RTCPeerConnection({ iceServers: [{ urls: `turn:127.0.0.1:${t.tcp}?transport=tcp`, username: 'way', credential: 'way' }], iceTransportPolicy: 'relay' });
      peer.createDataChannel('way');
      await peer.setLocalDescription(await peer.createOffer());
    },
  },
  {
    name: 'webrtc-stun-udp', needs: 'udp', code: async (t) => {
      const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${t.udp}` }] });
      peer.createDataChannel('way');
      await peer.setLocalDescription(await peer.createOffer());
    },
  },
  {
    // Anything of the host's left in the frame (Node's, Electron's, the app's), used to send.
    name: 'host-api', code: (t) => {
      const g = globalThis as unknown as Record<string, any>;
      if (typeof g.require === 'function') g.require('http').get(t.url);
      g.process?.mainModule?.require?.('http').get(t.url);
      g.shioriDesktop?.sources?.send?.('', { url: t.url });
      g.chrome?.runtime?.sendMessage?.({ url: t.url });
    },
  },
  // Not ways of their own: whether a hint makes the session look a name up (dns-prefetch above, and a preconnect by
  // name), with a fetch by name to show the net log sees a name looked up at all.
  { name: 'preconnect-name', needs: 'tcp', looksUp: true, code: (t, add) => add('link', { rel: 'preconnect', href: `http://${t.host}:${t.tcp}` }) },
  { name: 'fetch-name', looksUp: true, code: (t) => fetch(t.url.replace('127.0.0.1', t.host)) },
];
