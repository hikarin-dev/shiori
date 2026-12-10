// ext-bridge.js — the app's channel to the extension. It talks to the extension's content
// script (extension/content/bridge.js) over window.postMessage; that script relays to the
// extension service worker. When the extension isn't installed there is no relay, so request()
// times out to null and the app degrades gracefully (downloads and on-site capture need it;
// everything else works without). The one-way facts this window broadcasts (send) are also told to
// whoever in this window observes them (onSent), as they are sent: the app's own modules read the same
// facts an independent observer would. A message about one of the app's own sources (its `source`:
// browse.js builtIn) never goes out: the app alone supplies those, so a request about one is answered
// null at once, and a fact about one is told only to this window's observers. So is a fact about a source the
// desktop app runs installed (browse.js runsInstalled): its galleries' pages are the desktop app's to fetch.

import { builtIn, runsInstalled } from './browse.js';

const _own = (msg) => !!builtIn(msg?.source);

let _seq = 0;
let _sent = 0;
const _pending = new Map();
let _lastSent = null;
const _observers = new Set();
const _readies = new Set();

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__shiori !== 'from-ext') return;
  const d = e.data;
  if (d.ready === true) {
    if (_lastSent) window.postMessage({ __shiori: 'to-ext', msg: _lastSent }, location.origin);
    for (const ready of _readies) { try { ready(); } catch {} }
    return;
  }
  if (d.replyTo != null && _pending.has(d.replyTo)) {
    const resolve = _pending.get(d.replyTo);
    _pending.delete(d.replyTo);
    resolve(d.response);
  }
});

// Send a message to the extension SW; resolves with its response, or null if no extension answered.
export function request(msg, timeoutMs = 8000) {
  if (_own(msg)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = ++_seq;
    _pending.set(id, resolve);
    setTimeout(() => { if (_pending.has(id)) { _pending.delete(id); resolve(null); } }, timeoutMs);
    window.postMessage({ __shiori: 'to-ext', id, msg }, location.origin);
  });
}

// Send a one-way bridge message without tracking a reply. (One about a source that isn't built in goes out once the
// desktop app has said whether it runs that source, unless a newer one was sent meanwhile.)
export function send(msg) {
  const mine = ++_sent;
  _lastSent = null;
  if (!_own(msg)) {
    runsInstalled(msg?.source).then((kept) => {
      if (kept || mine !== _sent) return;
      _lastSent = msg;
      window.postMessage({ __shiori: 'to-ext', msg }, location.origin);
    }, () => {});
  }
  for (const observe of _observers) { try { observe(msg); } catch {} }
}

// `observe(msg)` for each one-way message this window sends from now on. Returns the way to stop.
export function onSent(observe) {
  _observers.add(observe);
  return () => _observers.delete(observe);
}

// `ready()` whenever the relay says it is ready (injected, or come back): what was asked before it may not have arrived.
export function onReady(ready) {
  _readies.add(ready);
  return () => _readies.delete(ready);
}

// Is the extension actually alive behind the relay? Round-trips to its service worker, so a
// disabled/reloaded extension reads as unavailable (its orphaned content script can't answer).
export async function available() { return !!(await request({ type: 'PING' }, 1500)); }
