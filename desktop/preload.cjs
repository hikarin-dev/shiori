// preload.cjs — tells the app's page where its library is: the desktop app's local server and its
// pairing token. The main process answers only for the app's own pages. It also carries the page's
// requests to the desktop app (Settings → System, backups: `shell(action, ...args)`), says where on
// disk a file dropped or picked in the page is (`pathOf`: '' for one that isn't a file there), and
// tells the main process which language the app is in, so its dialogs, tray and title bar speak it too. And it
// carries the requests of the app's built-in sources (`sourceFetch(sourceId, request)`: source-fetch.js), and their
// sign-ins (`sourceSignIn(sourceId)`, answered once its window is closed; `sourceSignOut(sourceId)`: source-sign-in.js), and a page
// of an installed source's site that asks something of the person first (`sourceCheck(sourceId, address)`: the same).
// And, for the runner page alone (the main process refuses any other), the installed sources (`sources`:
// source-library/surface.ts): a frame's port arrives as a message on the window, { shioriSourcePort: frame }
// with the port, since a port can't cross into the page any other way; an exchange with a source's site page
// (`page(id, name, route, value)`); the key entered for a source's sign-in (`secret(id, setting)`), for the gate to
// attach; whether a sign-in to a source is kept (`signedIn(id)`); `serve(answer)`, by which the runner page
// answers every page's calls of them; and `signed(heard)`, which hears each of them signed in to or out of. Those
// calls, for the app's own pages (`installed`: source-library/asking.ts):
// the installed sources as Browse lists them, one call of one, and `watch(heard)`, told once what is installed changes;
// and the repositories they are installed from (`repositories(action, ...args)`: source-library/repositories.ts), for
// the app's windows alone.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const config = ipcRenderer.sendSync('shiori:config');
if (config) {
  contextBridge.exposeInMainWorld('shioriDesktop', {
    ...config,
    shell: (action, ...args) => ipcRenderer.invoke('shiori:shell', action, args),
    pathOf: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
    sourceFetch: (sourceId, request) => ipcRenderer.invoke('shiori:source-fetch', sourceId, request),
    sourceSignIn: (sourceId) => ipcRenderer.invoke('shiori:source-sign-in', sourceId),
    sourceSignOut: (sourceId) => ipcRenderer.invoke('shiori:source-sign-out', sourceId),
    sourceCheck: (sourceId, address) => ipcRenderer.invoke('shiori:source-check', sourceId, address),
    sources: {
      list: () => ipcRenderer.invoke('sources:list'),
      open: (id) => ipcRenderer.invoke('sources:open', id),
      close: (frame) => ipcRenderer.invoke('sources:close', frame),
      send: (id, request, ask) => ipcRenderer.invoke('sources:send', id, request, ask),
      read: async (ask, most, progress) => {
        const heard = (_event, of, received) => { if (of === ask) progress?.(received); };
        ipcRenderer.on('sources:progress', heard);
        try { return await ipcRenderer.invoke('sources:read', ask, most); } finally { ipcRenderer.off('sources:progress', heard); }
      },
      stop: (ask) => ipcRenderer.invoke('sources:stop', ask),
      page: (id, name, route, value) => ipcRenderer.invoke('sources:page', id, name, route, value),
      pass: (id, name) => ipcRenderer.invoke('sources:pass', id, name),
      secret: (id, setting) => ipcRenderer.invoke('sources:secret', id, setting),
      setting: (id, setting) => ipcRenderer.invoke('sources:setting', id, setting),
      choose: (id, setting, value) => ipcRenderer.invoke('sources:choose', id, setting, value),
      signedIn: (id) => ipcRenderer.invoke('sources:signed-in', id),
      serve: (answer) => {
        ipcRenderer.on('installed:ask', async (_event, n, source, call, args) => ipcRenderer.send('installed:answered', n, await answer(source, call, args)));
      },
      signed: (heard) => { ipcRenderer.on('sources:signed', (_event, id) => heard(id)); },
      changed: (heard) => { ipcRenderer.on('sources:changed', (_event, ids) => heard(ids)); },
    },
    installed: {
      sources: () => ipcRenderer.invoke('installed:sources'),
      call: (source, call, args) => ipcRenderer.invoke('installed:call', source, call, args),
      watch: (heard) => { ipcRenderer.on('installed:changed', () => heard()); },
    },
    repositories: (action, ...args) => ipcRenderer.invoke('shiori:repositories', action, ...args),
  });
  ipcRenderer.on('sources:port', (event, frame) => window.postMessage({ shioriSourcePort: frame }, '*', event.ports));
  // The language chosen in Settings (i18n.js keeps it in localStorage), else the one the app picked
  // and set on <html lang> once its page loaded; reported again whenever it changes.
  const report = () => {
    let chosen = null;
    try { chosen = localStorage.getItem('shiori-lang'); } catch {}
    ipcRenderer.send('shiori:lang', chosen || document.documentElement.lang || '');
  };
  window.addEventListener('load', report);
  window.addEventListener('shiori-lang-change', report);
}
