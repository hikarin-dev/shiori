// stand-in-accounts.mjs — an account service for browser tests, on a free port of its own (never the
// real one's): the four calls the app makes (link/start, link/poll, me, link/revoke), answering as
// the account service's contract says. A test settles a link request itself (`approve`, `deny`),
// names the keys that are good (`keys`: key → account name), and can stop it answering (`online`).
// It lets any page ask (CORS) and keeps every request it was asked.
import http from 'node:http';

export async function startAccounts({ serverUrl = 'http://127.0.0.1:1' } = {}) {
  const state = { online: true, serverUrl, requests: [], keys: new Map(), pending: new Map(), count: 0, limited: false };
  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname.replace(/^\/account\/api/, '');
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST', 'Cache-Control': 'no-store' };
    if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString() || '{}') : null;
    const key = (req.headers.authorization || '').replace(/^Bearer /, '');
    state.requests.push({ method: req.method, path, key, body });
    const json = (value, status = 200) => { res.writeHead(status, { ...headers, 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (!state.online) { res.writeHead(503, headers); res.end('down'); return; }
    if (path === '/link/start') {
      if (state.limited) return json({ error: 'wait' }, 429);
      const n = ++state.count, code = `TEST-${String(2000 + n)}`, poll = `poll-${n}`;
      state.pending.set(poll, { state: 'pending', device: body.device, code });
      return json({ code, poll, page: `${origin}/account/link?code=${code}`, expires: Date.now() + 600_000, interval: 0.15 });
    }
    if (path === '/link/poll') {
      const request = state.pending.get(body.poll);
      if (!request) return json({ state: 'expired' });
      if (request.state === 'pending') return json({ state: 'pending' });
      state.pending.delete(body.poll);
      if (request.state === 'denied') return json({ state: 'denied' });
      state.keys.set(request.key, request.name);
      return json({ state: 'approved', key: request.key, name: request.name, serverUrl: state.serverUrl });
    }
    if (path === '/me') return state.keys.has(key) ? json({ name: state.keys.get(key) }) : json({ error: 'key' }, 401);
    if (path === '/link/revoke') { state.keys.delete(key); return json({ ok: true }); }
    json({ error: 'not-found' }, 404);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const latest = () => [...state.pending.values()].at(-1);
  return {
    origin, site: `${origin}/account`, state,
    // The newest request settled as the account's owner would on the site.
    approve(name = 'jane@example.org', key = `shiori_key-${state.count}`) { Object.assign(latest(), { state: 'approved', name, key }); return key; },
    deny() { latest().state = 'denied'; },
    asked: (path) => state.requests.filter((r) => r.path === path),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}
