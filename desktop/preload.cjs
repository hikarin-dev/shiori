// preload.cjs — tells the app's page where its library is: the desktop app's local server and its
// pairing token. The main process answers only for the app's own pages. It also carries the page's
// requests to the desktop app (Settings → System, backups: `shell(action, ...args)`), says where on
// disk a file dropped or picked in the page is (`pathOf`: '' for one that isn't a file there), and
// tells the main process which language the app is in, so its dialogs, tray and title bar speak it too. And it
// carries the requests of the app's built-in sources (`sourceFetch(sourceId, request)`: source-fetch.js), and their
// sign-ins (`sourceSignIn(sourceId)`, answered once its window is closed; `sourceSignOut(sourceId)`: source-sign-in.js).
// And, for the runner page alone (the main process refuses any other), the installed sources (`sources`:
// source-library/surface.ts): a frame's port arrives as a message on the window, { shioriSourcePort: frame }
// with the port, since a port can't cross into the page any other way.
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
    },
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
