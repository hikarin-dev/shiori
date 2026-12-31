// desktop-rtc.js — a library connection to Shiori Desktop on another computer, over WebRTC, with the part
// of WebSocket's interface desktop-backend.js uses. A page of this site is secure, and a WebSocket to an
// address on the network would mark it insecure (Chrome, which then shows the address bar over an
// installed app) or is refused (Firefox, Safari); a data channel is encrypted with the certificate the
// page expects of that computer, and is neither. Nothing goes over the internet.
//
// Nobody carries the two sides' descriptions to one another: the page makes up the other's from its
// address and its certificate's fingerprint, naming it by PREFIX and its own password, which is all the
// other side needs to make up this one's (desktop/server/rtc.js, which also says how frames travel).

const PREFIX = 'shiori+v1+';
const PIECE_BYTES = 64 * 1024;
const WAITING_BYTES = 1024 * 1024;   // handed to the channel and not yet sent, at most about this
const OPEN_MS = 5000;
const LOST_MS = 4000;                // out of touch this long, the connection is given up

const fingerprintOf = (certificate) => [...atob(certificate.replace(/-/g, '+').replace(/_/g, '/'))]
  .map((c) => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');

const descriptionOf = (urls, certificate, password, mid) => ['v=0', 'o=- 0 0 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=ice-lite',
  `a=group:BUNDLE ${mid}`, 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', `a=mid:${mid}`, 'a=ice-options:ice2',
  `a=ice-ufrag:${PREFIX}${password}`, `a=ice-pwd:${PREFIX}${password}`, `a=fingerprint:sha-256 ${fingerprintOf(certificate)}`,
  'a=setup:passive', 'a=sctp-port:5000', 'a=max-message-size:262144',
  ...urls.map((url, i) => { const { hostname, port } = new URL(url); return `a=candidate:${i + 1} 1 UDP ${2122260223 - i} ${hostname} ${port} typ host`; }),
  'a=end-of-candidates', ''].join('\r\n');

export class RtcSocket {
  readyState = 0;
  refused = false;   // that computer answered, and didn't let this page in
  onopen = null; onmessage = null; onclose = null;
  #urls; #peer = null; #channel = null; #queue = []; #frame = null; #filled = 0; #timer;

  // `urls`: the addresses that computer may have (any that answers is used).
  constructor(urls, certificate, query) {
    this.#urls = urls;
    this.#timer = setTimeout(() => this.close(), OPEN_MS);
    this.#start(certificate, query).catch(() => this.close());
  }

  async #start(certificate, query) {
    const peer = this.#peer = new RTCPeerConnection();
    const channel = this.#channel = peer.createDataChannel('library');
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = WAITING_BYTES / 4;
    channel.onbufferedamountlow = () => this.#flush();
    channel.onopen = () => channel.send(query);
    channel.onclose = () => this.close();
    channel.onmessage = ({ data }) => this.#receive(data);
    let lost = 0;
    peer.onconnectionstatechange = () => {
      clearTimeout(lost);
      if (peer.connectionState === 'failed') this.close();
      else if (peer.connectionState === 'disconnected') lost = setTimeout(() => this.close(), LOST_MS);
    };
    await peer.setLocalDescription(await peer.createOffer());
    const { sdp } = peer.localDescription;
    const said = (name) => new RegExp(`^a=${name}:(.*?)\\s*$`, 'm').exec(sdp)[1];
    await peer.setRemoteDescription({ type: 'answer', sdp: descriptionOf(this.#urls, certificate, said('ice-pwd'), said('mid')) });
  }

  #receive(data) {
    if (this.readyState === 0) {
      if (data !== 'open') { this.refused = true; this.close(); return; }
      clearTimeout(this.#timer);
      this.readyState = 1;
      this.onopen?.();
      return;
    }
    if (typeof data === 'string') { this.#frame = new Uint8Array(Number(data)); this.#filled = 0; return; }
    this.#frame.set(new Uint8Array(data), this.#filled);
    this.#filled += data.byteLength;
    if (this.#filled === this.#frame.length) this.onmessage?.({ data: this.#frame.buffer });
  }

  send(bytes) {
    this.#queue.push(String(bytes.length));
    for (let at = 0; at < bytes.length; at += PIECE_BYTES) this.#queue.push(bytes.subarray(at, at + PIECE_BYTES));
    this.#flush();
  }
  #flush() {
    let sent = 0;
    while (sent < this.#queue.length && this.readyState === 1 && this.#channel.bufferedAmount < WAITING_BYTES) this.#channel.send(this.#queue[sent++]);
    this.#queue.splice(0, sent);
  }

  // Which of the addresses it is connected to.
  async url() {
    const stats = await this.#peer.getStats();
    let at = null;
    stats.forEach((s) => { if (s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded'))) at = stats.get(s.remoteCandidateId); });
    return this.#urls.find((url) => new URL(url).hostname === at?.address) ?? this.#urls[0];
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#queue = [];
    clearTimeout(this.#timer);
    this.#peer?.close();
    queueMicrotask(() => this.onclose?.());
  }
}
