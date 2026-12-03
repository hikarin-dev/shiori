// stand-in-sign-in.mjs — the desktop app's sign-in for the stand-in sources (stand-in-sources.mjs), installed after
// them: signInStandIn(page, { sources, signedIn }) gives the sources named a sign-in (their registry entries' `signIn`)
// and their modules an account() asking "standin://x/<id>/account", answered with who is signed in there now
// (`signedIn`: { <id>: { name } }, a source absent: no one), and stands in for the window's bridge
// (window.shioriDesktop.sourceSignIn / sourceSignOut, as desktop/preload.cjs gives them). A sign-in "window" stays open
// until the test closes it: window.__signIn.close(id, who) (who: { name } signed in, null not, undefined as it was).
// Every call is kept in window.__signIn.calls ([in|out, id]), every account asked in window.__signIn.asked; a sign-out
// signs the source out there.
export const signInStandIn = (page, spec) => page.evaluateOnNewDocument(install, spec);

function install({ sources, signedIn = {} }) {
  const state = { signedIn: { ...signedIn }, calls: [], asked: [], open: new Map() };
  const wiring = globalThis.__standIn.wiring;
  const ACCOUNT = (id) => `standin://x/${id}/account`;
  for (const entry of wiring.registry.filter((e) => sources.includes(e.id))) {
    entry.signIn = { page: `https://example.com/${entry.id}/sign-in`, cookies: ['example.com'] };
    const load = entry.load;
    entry.load = async () => {
      const { default: open } = await load();
      return { default: (tools) => ({ ...open(tools), account: async () => JSON.parse((await tools.fetch(ACCOUNT(entry.id))).text) }) };
    };
  }
  const transport = wiring.transport;
  wiring.transport = (id, request) => {
    if (request.url !== ACCOUNT(id)) return transport(id, request);
    state.asked.push(id);
    globalThis.__standIn.requests.push(request.url);
    return { status: 200, url: request.url, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(state.signedIn[id] ?? null)).buffer };
  };
  state.close = (id, who) => {
    if (who === null) delete state.signedIn[id]; else if (who) state.signedIn[id] = who;
    state.open.get(id)?.();
    state.open.delete(id);
  };
  window.shioriDesktop = {
    sourceSignIn: (id) => { state.calls.push(['in', id]); return new Promise((resolve) => state.open.set(id, resolve)); },
    sourceSignOut: async (id) => { state.calls.push(['out', id]); delete state.signedIn[id]; },
  };
  globalThis.__signIn = state;
}
