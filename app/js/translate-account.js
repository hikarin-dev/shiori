// translate-account.js — this device linked to a Shiori Translate account. The account service is
// asked for a link request (a short code and the page to approve it on); the person approves the
// code on that page, signed in to their account; asking again then gives this device a key of its
// own and the translation server's address, which Settings stores as if they had been typed. The
// key is the access token from then on: what is linked is told by the token itself.
//
// Pure: no DOM and no storage; the network is handed in (app/tests/translate-account.test.mjs).

import { TRANSLATE_SERVER } from './translate-server.js';

// Where the account service is: under the translation server's own address. (A
// `translateAccountSite` stored beside the settings stands in for it: the tests' stand-in, or the
// service at another address.)
export const ACCOUNT_SITE = `${TRANSLATE_SERVER}/account`;

// Whether an access token is an account's key (and not a token a server's owner handed out).
export const isAccountKey = (token) => typeof token === 'string' && token.trim().startsWith('shiori_');

// The name this device is listed under on the account page: what it runs in, on which system.
export function deviceName(host, nav = {}) {
  const ua = nav.userAgent || '';
  const system = nav.userAgentData?.platform
    || (/Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '');
  const app = host === 'desktop' ? 'Shiori Desktop' : host || 'Browser';
  return system ? `${app} on ${system}` : app;
}

// Why a link did not happen: `code` is 'cancelled', 'expired', 'denied', 'wait' (too many requests)
// or 'failed' (the account service did not answer, or not as expected).
export class LinkError extends Error {
  constructor(code) { super(`link ${code}`); this.name = 'LinkError'; this.code = code; }
}

const pause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new LinkError('cancelled'));
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  const stop = () => { clearTimeout(timer); reject(new LinkError('cancelled')); };
  signal?.addEventListener('abort', stop, { once: true });
});

export function createAccountClient({ site = ACCOUNT_SITE, fetch = (...args) => globalThis.fetch(...args), wait = pause, now = Date.now } = {}) {
  site = site.replace(/\/+$/, '');

  // One call of the account service: { status, data }, or null when nothing answered.
  async function ask(path, { body, key, signal } = {}) {
    try {
      const reply = await fetch(`${site}/api${path}`, {
        method: body ? 'POST' : 'GET', signal, cache: 'no-store',
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: reply.status, data: await reply.json().catch(() => null) };
    } catch {
      if (signal?.aborted) throw new LinkError('cancelled');
      return null;
    }
  }

  return {
    // The account's own pages: where it is managed, and where one is made.
    pages: { account: site, register: `${site}/login` },

    // A link request for this device: { code, page, poll, expires, interval }.
    async start(device, signal) {
      const reply = await ask('/link/start', { body: { device }, signal });
      const asked = reply?.data;
      if (reply?.status === 429) throw new LinkError('wait');
      if (reply?.status !== 200 || typeof asked?.code !== 'string' || typeof asked?.poll !== 'string') throw new LinkError('failed');
      // The page is one of the account service's own, whatever the answer says.
      const page = typeof asked.page === 'string' && asked.page.startsWith(`${site}/`) ? asked.page : `${site}/link?code=${encodeURIComponent(asked.code)}`;
      const expires = Number.isFinite(asked.expires) ? asked.expires : now() + 600_000;
      return { code: asked.code, page, poll: asked.poll, expires, interval: asked.interval > 0 ? asked.interval : 3 };
    },

    // Waits for the request to be approved: { key, name, serverUrl }. An ask that gets no answer is
    // made again at the next turn, until the request's time is up.
    async approved(request, signal) {
      for (;;) {
        await wait(request.interval * 1000, signal);
        const reply = await ask('/link/poll', { body: { poll: request.poll }, signal });
        const state = reply?.status === 200 ? reply.data?.state : null;
        if (state === 'approved') {
          const { key, name, serverUrl } = reply.data;
          if (!isAccountKey(key) || !/^https?:\/\//i.test(serverUrl || '')) throw new LinkError('failed');
          return { key, name: typeof name === 'string' ? name : '', serverUrl: serverUrl.replace(/\/+$/, '') };
        }
        if (state === 'denied' || state === 'expired') throw new LinkError(state);
        if (now() >= request.expires) throw new LinkError('expired');
      }
    },

    // Whose key this is: { name }; null for a key that is no longer good (removed on the account
    // page, or its account closed); undefined when the account service could not be asked.
    async who(key, signal) {
      const reply = await ask('/me', { key, signal }).catch(() => null);
      if (reply?.status === 200 && typeof reply.data?.name === 'string') return { name: reply.data.name };
      return reply?.status === 401 ? null : undefined;
    },

    // Gives this device's key up. Unlinking does not wait on it: a key not given up here is still
    // listed on the account page, to be removed there.
    async unlink(key) { await ask('/link/revoke', { body: {}, key }).catch(() => null); },
  };
}
