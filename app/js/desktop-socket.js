// desktop-socket.js — a library connection carried by plain requests, with the part of WebSocket's
// interface desktop-backend.js uses. What the app sends comes down the one answer to /api/stream;
// what this page sends goes up in posts to /api/send, one at a time, so it arrives in order. Both
// carry frames (desktop-wire.js), each after its length in four bytes; a length of 0 only says the
// connection stands. The first frame down is the id the posts name (server: request-connection.js).
//
// It is for a secure page whose library is on another computer. Chrome marks such a page insecure
// once it opens a ws: address there, and puts the address bar back over an installed app; plain
// requests, which it asks the person about first, leave the page secure.

const BATCH_BYTES = 1024 * 1024;   // frames waiting to be sent go together, up to about this

const lengthOf = (n) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, n, true); return out; };

async function* framesOf(body) {
  const reader = body.getReader();
  let part = new Uint8Array(4), filled = 0, isLength = true;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    for (let at = 0; at < value.length;) {
      const n = Math.min(part.length - filled, value.length - at);
      part.set(value.subarray(at, at + n), filled);
      filled += n;
      at += n;
      if (filled < part.length) break;
      filled = 0;
      const size = isLength ? new DataView(part.buffer).getUint32(0, true) : 0;
      if (!isLength) yield part;
      isLength = !size;
      part = new Uint8Array(size || 4);
    }
  }
}

export class RequestSocket {
  readyState = 0;
  // Why it couldn't open, when a WebSocket still can: an app from before /api/stream, or as many of
  // this browser's pages on it as leave it requests to send with.
  fallBack = false;
  onopen = null; onmessage = null; onclose = null;
  #url; #id = null; #queue = []; #sending = false; #ctrl = new AbortController();

  constructor(url, query) { this.#url = url; this.#run(query); }

  async #run(query) {
    try {
      const res = await fetch(`${this.#url}/api/stream?${query}`, { signal: this.#ctrl.signal, cache: 'no-store' });
      if (!res.ok) { this.fallBack = res.status === 429; return; }
      for await (const frame of framesOf(res.body)) {
        if (this.#id) { this.onmessage?.({ data: frame.buffer }); continue; }
        this.#id = new TextDecoder().decode(frame);
        this.readyState = 1;
        this.onopen?.();
      }
    } catch {
      if (!this.#id && !this.#ctrl.signal.aborted) this.fallBack = await this.#isOlderApp();
    } finally {
      this.readyState = 3;
      this.#ctrl.abort();
      this.onclose?.();
    }
  }

  // An app that answers, and doesn't say it takes these.
  async #isOlderApp() {
    try {
      const body = await (await fetch(`${this.#url}/api/ping`, { signal: AbortSignal.timeout(1500), cache: 'no-store' })).json();
      return body.app === 'shiori-desktop' && !body.streams;
    } catch { return false; }
  }

  send(bytes) { this.#queue.push(bytes); this.#flush(); }

  async #flush() {
    if (this.#sending) return;
    this.#sending = true;
    try {
      while (this.#queue.length && this.readyState === 1) {
        const parts = [];
        let size = 0;
        while (this.#queue.length && (!size || size + this.#queue[0].length <= BATCH_BYTES)) {
          const frame = this.#queue.shift();
          parts.push(lengthOf(frame.length), frame);
          size += frame.length;
        }
        const res = await fetch(`${this.#url}/api/send?c=${this.#id}`, { method: 'POST', body: new Blob(parts), signal: this.#ctrl.signal, cache: 'no-store' });
        if (!res.ok) throw new Error('the desktop app no longer has this connection');
      }
    } catch { this.close(); } finally { this.#sending = false; }
  }

  close() { if (this.readyState < 2) this.readyState = 2; this.#ctrl.abort(); }
}
