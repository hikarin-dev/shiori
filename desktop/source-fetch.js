// source-fetch.js — the requests of the app's built-in sources (app/js/browse.js), which a page can't make
// itself (the sources' sites don't let other sites read them), carried out here for the library's pages: its
// windows (main.js: 'shiori:source-fetch'), and a page at its address in a browser or a site's tab using its
// library (server/server.js 'sourceFetch'). Never a general way out: a request goes only to an https host the
// registry (app/js/sources/registry.js) lists for the source asking, a redirect only to another of them, and
// only a few request headers may be set. Its answer: { status, url (after any redirect), headers (a few, by
// lower-case name), body: ArrayBuffer }. A request the rules refuse, or that fails, throws.

// What a source may set (a site's image host may serve only its own site as the Referer).
export const REQUEST_HEADERS = ['accept', 'referer', 'x-requested-with'];
// What the engine is told of an answer.
export const ANSWER_HEADERS = ['content-type', 'last-modified', 'retry-after'];
const TIMEOUT = 60_000;

// `sources`: the registry's SOURCES ({ id, hosts }). `send({ url, headers, follow, signal })` makes one request,
// following a redirect only where `follow(url)` says so (else it throws), and resolves { status, url, headers,
// body } (its headers by lower-case name, body bytes).
export function sourceFetcher({ sources, send }) {
  const hosts = new Map(sources.map((s) => [s.id, new Set(s.hosts)]));
  const allowed = (id, address) => {
    let url;
    try { url = new URL(address); } catch { return false; }
    return url.protocol === 'https:' && !url.username && !url.password && !!hosts.get(id)?.has(url.hostname) && !url.port;
  };
  return async function fetchFor(sourceId, request) {
    const url = request?.url;
    if (typeof url !== 'string' || !allowed(sourceId, url)) throw new Error(`refused: ${sourceId} may not reach ${url}`);
    const headers = {};
    for (const [name, value] of Object.entries(request.headers || {})) {
      if (!REQUEST_HEADERS.includes(name.toLowerCase()) || typeof value !== 'string') throw new Error(`refused: header ${name}`);
      headers[name.toLowerCase()] = value;
    }
    const answer = await send({ url, headers, follow: (next) => allowed(sourceId, next), signal: AbortSignal.timeout(TIMEOUT) });
    const kept = {};
    for (const name of ANSWER_HEADERS) {
      const value = answer.headers?.[name];
      if (value != null) kept[name] = Array.isArray(value) ? value.join(', ') : String(value);
    }
    const body = answer.body;
    return { status: answer.status, url: answer.url, headers: kept,
      body: body instanceof ArrayBuffer ? body : body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
}

// `send` over Electron's net module on `session` (its cookies sent and kept). A header a request sets is sent as
// given: Chromium refuses a Referer its referrer policy would not send, so the policy lets every one through.
export const netSend = (net, session) => ({ url, headers, follow, signal }) => new Promise((resolve, reject) => {
  const request = net.request({ url, session, redirect: 'manual', useSessionCookies: true, referrerPolicy: 'unsafe-url' });
  for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
  let at = url;
  request.on('redirect', (_status, _method, next) => {
    if (follow(next)) { at = next; request.followRedirect(); return; }
    request.abort();
    reject(new Error(`refused: a redirect to ${next}`));
  });
  request.on('response', (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, url: at, headers: response.headers, body: Buffer.concat(chunks) }));
    response.on('error', reject);
  });
  request.on('error', reject);
  request.on('abort', () => reject(new Error('aborted')));
  signal.addEventListener('abort', () => request.abort());
  request.end();
});
