// source-relay-preload.cjs — beside the relay page of an installed source's walled window (source-library/wall.ts).
// It hands the page what the main process sends it to open (the frame's boot script, the source's script, the
// frame's first message) and carries the port the page hands back to the main process. Nothing else: the page is
// given no API, and the frames in it never see this.
const { ipcRenderer } = require('electron');

ipcRenderer.once('wall:open', (_event, open) => window.postMessage({ ...open, shioriRelay: 'open' }, '*'));
// (Only what the page itself posts on its own window: a frame in it posts from another.)
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.shioriRelay === 'port' && event.ports[0]) ipcRenderer.postMessage('wall:port', null, [event.ports[0]]);
  else if (event.data?.shioriRelay === 'failed') ipcRenderer.send('wall:failed');
});
