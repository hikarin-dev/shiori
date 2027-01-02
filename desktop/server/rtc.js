// rtc.js — library connections from the website's pages on other devices, over WebRTC. A secure page
// can't open a WebSocket to an address on the network (Firefox refuses it, Chrome marks the page
// insecure), nor can this computer have a certificate every browser trusts; a WebRTC data channel is
// encrypted with a certificate the page is told of beforehand (identity.js), and needs neither.
//
// Nothing carries the two sides' descriptions to one another, as WebRTC has it done (libp2p's "WebRTC
// Direct", version 2): the page makes up this side's from the link's address and fingerprint, naming it
// by PREFIX and the page's own password; the first packet to arrive says both names, from which the
// page's description is made up here. The page is not known by its certificate, but by the key it says
// first (its connection's query, as a WebSocket's address has it), answered 'open' or 'refused'.
//
// A frame (desktop-wire.js) travels as its length, in a text message, then its bytes in as many binary
// ones as it takes. The other side: app/js/desktop-rtc.js.
import { EventEmitter } from 'node:events';

const PREFIX = 'shiori+v1+';
const NAME = /^[A-Za-z0-9+/]{4,256}$/;   // what an ICE name or password may hold (it goes into a description)
const PIECE_BYTES = 64 * 1024;
const WAITING_BYTES = 1024 * 1024;       // handed to the channel and not yet sent, at most about this
const OPEN_MS = 10000;                   // a page has this long to connect and say its key
const CLOSE_MS = 1000;
const MAX_OPENING = 32;                  // pages doing so at once (anyone on the network can start one)

const descriptionOf = (name, password) => ['v=0', 'o=- 0 0 IN IP4 0.0.0.0', 's=-', 't=0 0',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:0', 'a=ice-options:ice2',
  `a=ice-ufrag:${name}`, `a=ice-pwd:${password}`, `a=fingerprint:sha-256 ${Array(32).fill('00').join(':')}`,
  'a=setup:active', 'a=sctp-port:5000', 'a=max-message-size:262144', ''].join('\r\n');

// One page's connection, with the part of a WebSocket's interface server.js uses.
class RtcConnection extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  #peer; #channel; #maxFrame; #parts = []; #queue = []; #frame = null; #filled = 0;

  constructor(peer, channel, maxFrame) {
    super();
    this.#peer = peer;
    this.#channel = channel;
    this.#maxFrame = maxFrame;
    channel.setBufferedAmountLowThreshold(WAITING_BYTES / 4);
    channel.onBufferedAmountLow(() => this.#flush());
  }

  // One frame, or part of one until `fin`, as ws takes them.
  send(data, { fin = true } = {}) {
    if (this.readyState !== this.OPEN) return;
    this.#parts.push(data);
    if (!fin) return;
    this.#queue.push(String(this.#parts.reduce((n, part) => n + part.byteLength, 0)));
    for (const part of this.#parts) for (let at = 0; at < part.byteLength; at += PIECE_BYTES) this.#queue.push(part.subarray(at, at + PIECE_BYTES));
    this.#parts = [];
    this.#flush();
  }
  #flush() {
    try {
      let sent = 0;
      while (sent < this.#queue.length && this.readyState === this.OPEN && this.#channel.bufferedAmount() < WAITING_BYTES) {
        const piece = this.#queue[sent++];
        if (typeof piece === 'string') this.#channel.sendMessage(piece); else this.#channel.sendMessageBinary(piece);
      }
      this.#queue.splice(0, sent);
    } catch { this.terminate(); }
  }

  receive(message) {
    if (typeof message === 'string') {
      const size = Number(message);
      if (this.#frame || !Number.isSafeInteger(size) || size <= 0 || size > this.#maxFrame) { this.terminate(); return; }
      this.#frame = Buffer.allocUnsafe(size);
      this.#filled = 0;
      return;
    }
    if (!this.#frame || this.#filled + message.byteLength > this.#frame.length) { this.terminate(); return; }
    this.#frame.set(new Uint8Array(message.buffer ?? message, message.byteOffset ?? 0, message.byteLength), this.#filled);
    this.#filled += message.byteLength;
    if (this.#filled < this.#frame.length) return;
    const frame = this.#frame;
    this.#frame = null;
    this.emit('message', frame, true);
  }

  ended() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#queue = [];
    this.emit('close');
  }
  terminate() { this.#peer.close(); this.ended(); }
  close() { this.terminate(); }
}

// Take pages' connections on UDP `port`, with `identity`'s certificate. `admit(query)` says whether the page
// that says it is let in, and `connected(connection)` is handed it. Resolves { close }; rejects when the port
// or the component that speaks WebRTC can't be had.
export async function listenRtc({ port, identity, maxFrame, admit, connected }) {
  const { IceUdpMuxListener, PeerConnection } = (await import('node-datachannel')).default;
  const peers = new Map();   // each page's connection, by the name it made up for this side
  let opening = 0, emptied = null;
  const listener = new IceUdpMuxListener(port, '0.0.0.0');

  listener.onUnhandledStunRequest(({ localUfrag: ours, ufrag: theirs, host, port: from }) => {
    const password = ours?.startsWith(PREFIX) ? ours.slice(PREFIX.length) : '';
    if (peers.has(ours) || opening >= MAX_OPENING || !NAME.test(password) || password.length < 22 || !NAME.test(theirs)) return;
    const peer = new PeerConnection('page', { iceServers: [], enableIceUdpMux: true, portRangeBegin: port, portRangeEnd: port,
      certificatePemFile: identity.certificate, keyPemFile: identity.privateKey, disableFingerprintVerification: true,
      disableAutoNegotiation: true, maxMessageSize: 262144 });
    peers.set(ours, peer);
    opening++;
    let connection = null, waiting = true, over = false;
    const opened = () => { if (waiting) { waiting = false; opening--; clearTimeout(late); } };
    const end = () => {
      if (over) return;
      over = true;
      opened();
      connection?.ended();
      peer.close();
      // (Its last word comes a moment after: until then it is not gone.)
      if (peer.state() === 'closed') gone(); else peer.onStateChange((state) => { if (state === 'closed') gone(); });
    };
    const gone = () => { peers.delete(ours); if (!peers.size) emptied?.(); };
    const late = setTimeout(end, OPEN_MS);
    peer.onStateChange((state) => { if (['disconnected', 'failed', 'closed'].includes(state)) end(); });
    peer.onDataChannel((channel) => {
      peer.channel = channel;   // (kept with it: a channel nothing holds is closed)
      channel.onClosed(end);
      channel.onError(end);
      channel.onMessage((message) => {
        if (connection) { connection.receive(message); return; }
        if (!waiting) return;
        const who = typeof message === 'string' ? admit(new URLSearchParams(message)) : null;
        opened();
        channel.sendMessage(who ? 'open' : 'refused');
        if (!who) { setTimeout(end, 1000).unref(); return; }
        connection = Object.assign(new RtcConnection(peer, channel, maxFrame), who);
        connected(connection);
      });
    });
    try {
      peer.setRemoteDescription(descriptionOf(theirs, password), 'offer');
      peer.setLocalDescription('answer', { iceUfrag: ours, icePwd: ours });
      peer.addRemoteCandidate(`candidate:1 1 UDP 2122260223 ${host} ${from} typ host`, '0');
    } catch { end(); }
  });

  return {
    // Resolves once the last page's connection is gone (what is told of one after the app has exited would crash it).
    async close() {
      listener.stop();
      const all = new Promise((resolve) => { emptied = resolve; });
      for (const peer of [...peers.values()]) peer.close();
      if (peers.size) await Promise.race([all, new Promise((resolve) => setTimeout(resolve, CLOSE_MS))]);
    },
  };
}
