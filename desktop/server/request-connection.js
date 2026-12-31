// request-connection.js — a library connection carried by plain requests, for a site's page that
// can't open a WebSocket here without its browser marking it insecure (app/js/desktop-socket.js says
// when, and how the frames travel). It has the part of a WebSocket's interface server.js uses.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';

const BEAT_MS = 15000;   // a page gone without a word is noticed by writing to it

const lengthOf = (n) => { const out = Buffer.alloc(4); out.writeUInt32LE(n); return out; };

export class RequestConnection extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  id = crypto.randomUUID();
  #res; #parts = [];

  // `res`: the answer to /api/stream, its head written.
  constructor(res) {
    super();
    this.#res = res;
    const beat = setInterval(() => res.write(lengthOf(0)), BEAT_MS);
    beat.unref();
    res.on('error', () => {});
    res.on('close', () => { clearInterval(beat); this.readyState = 3; this.emit('close'); });
    this.send(Buffer.from(this.id));
  }

  // One frame, or part of one until `fin`, as ws takes them.
  send(data, { fin = true } = {}) {
    if (this.readyState !== this.OPEN) return;
    this.#parts.push(data);
    if (!fin) return;
    this.#res.cork();
    this.#res.write(lengthOf(this.#parts.reduce((n, part) => n + part.byteLength, 0)));
    for (const part of this.#parts) this.#res.write(part);
    this.#res.uncork();
    this.#parts = [];
  }

  // The frames of one post, in order. Whether they add up.
  receive(body) {
    const frames = [];
    for (let at = 0; at < body.length;) {
      const end = at + 4 <= body.length ? at + 4 + body.readUInt32LE(at) : Infinity;
      if (end > body.length) return false;
      frames.push(body.subarray(at + 4, end));
      at = end;
    }
    for (const frame of frames) this.emit('message', frame, true);
    return true;
  }

  close() { this.readyState = 2; this.#res.end(); }
  terminate() { this.readyState = 2; this.#res.destroy(); }
}
