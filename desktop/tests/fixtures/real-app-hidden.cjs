// real-app-hidden.cjs — preloaded into Shiori Desktop's main process from outside the app (Electron's `-r`) by
// real-app.e2e.ts, which starts the real main.js: whatever the app does, nothing reaches the screen or the keyboard and
// nothing outside the computer is asked. Every window is made hidden and kept so (its pages still drawn, as a window on
// screen draws them); the tray, notifications, dialogs and the shell do nothing; nothing is registered with Windows.
// What the app asked of them is said on stdout, a line `[hidden] {json}` each, for the test to read; a file the test
// makes quits it (below). Refused: a packaged program (it would look for updates), a start without a data folder and
// a library folder of its own (it would share the person's, and their app's lock), and one open to other devices.
const electron = require('electron');
const { EventEmitter } = require('node:events');
const { registerHooks } = require('node:module');
const path = require('node:path');

const { app } = electron;
const said = (what, detail = {}) => process.stdout.write(`[hidden] ${JSON.stringify({ what, ...detail })}\n`);
const refuse = (why) => { said('refused', { why }); process.exit(1); };
if (app.isPackaged) refuse('a packaged program looks for updates');
if (!process.env.SHIORI_USER_DATA || !process.env.SHIORI_LIBRARY_DIR) refuse('SHIORI_USER_DATA and SHIORI_LIBRARY_DIR name folders of its own');
try {
  if (JSON.parse(require('node:fs').readFileSync(path.join(process.env.SHIORI_USER_DATA, 'settings.json'), 'utf8'))?.lan) refuse('open to other devices');
} catch {}
app.setPath('userData', path.resolve(process.env.SHIORI_USER_DATA));   // (main.js sets it too: here, before anything else runs)
// Anything not on this computer is asked through a proxy that isn't there, so it fails rather than leave.
app.commandLine.appendSwitch('proxy-server', 'http://127.0.0.1:9');

// Windows: made hidden, and never shown, raised, maximized or focused. Their pages are drawn off screen, so they run as
// a page on screen does: a page in a window never shown runs no animation frame, and sees nothing come into view.
const offscreen = (o = {}) => ({ ...o, webPreferences: { ...o.webPreferences, offscreen: true } });
class BaseWindow extends electron.BaseWindow { constructor(o) { super({ ...o, show: false }); } }
class BrowserWindow extends electron.BrowserWindow { constructor(o) { super({ ...offscreen(o), show: false }); } }
class WebContentsView extends electron.WebContentsView { constructor(o) { super(offscreen(o)); } }
for (const proto of [electron.BaseWindow.prototype, electron.BrowserWindow.prototype]) {
  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore', 'setFullScreen', 'setKiosk', 'flashFrame', 'setAlwaysOnTop']) {
    proto[name] = function hidden() { said('window', { asked: name }); };
  }
}

// The tray: an icon never made.
class Tray extends EventEmitter {
  constructor() { super(); said('tray'); }
  setToolTip() {}
  setContextMenu() {}
  setImage() {}
  displayBalloon() { said('balloon'); }
  isDestroyed() { return false; }
  destroy() {}
}
// Notifications: never shown.
class Notification extends EventEmitter {
  static isSupported() { return false; }
  show() { said('notification'); }
  close() {}
}

// Dialogs: answered as the person who closes them would (their cancel), and said.
const { dialog, shell } = electron;
const cancel = (options) => (typeof options?.cancelId === 'number' ? options.cancelId : Math.max(0, (options?.buttons?.length ?? 1) - 1));
const last = (args) => args.find((a) => a && typeof a === 'object' && !('webContents' in a) && !('contentView' in a)) ?? {};
dialog.showMessageBox = async (...args) => { said('dialog', { message: last(args).message }); return { response: cancel(last(args)), checkboxChecked: false }; };
dialog.showMessageBoxSync = (...args) => { said('dialog', { message: last(args).message }); return cancel(last(args)); };
dialog.showOpenDialog = async () => { said('dialog', { kind: 'open' }); return { canceled: true, filePaths: [] }; };
dialog.showOpenDialogSync = () => { said('dialog', { kind: 'open' }); return undefined; };
dialog.showSaveDialog = async () => { said('dialog', { kind: 'save' }); return { canceled: true, filePath: '' }; };
dialog.showSaveDialogSync = () => { said('dialog', { kind: 'save' }); return undefined; };
dialog.showErrorBox = (title, content) => said('dialog', { kind: 'error', title, content });
dialog.showCertificateTrustDialog = async () => { said('dialog', { kind: 'certificate' }); };
// The shell: nothing opened in another program.
shell.openExternal = async (url) => { said('shell', { openExternal: url }); };
shell.openPath = async (path) => { said('shell', { openPath: path }); return ''; };
shell.showItemInFolder = (path) => said('shell', { showItemInFolder: path });
shell.beep = () => {};
// Nothing registered with Windows, and no second process started.
for (const name of ['setAsDefaultProtocolClient', 'setLoginItemSettings', 'setUserTasks', 'setJumpList', 'addRecentDocument', 'focus', 'relaunch', 'setBadgeCount']) {
  app[name] = () => { said('app', { asked: name }); return false; };
}
electron.globalShortcut && app.whenReady().then(() => { electron.globalShortcut.register = () => { said('app', { asked: 'globalShortcut' }); return false; }; });

// The app's `import … from 'electron'` is answered with these in place of Electron's own.
const instead = { BaseWindow, BrowserWindow, WebContentsView, Tray, Notification };
globalThis.__shioriHidden = (name) => {
  if (name in instead) return instead[name];
  try { return electron[name]; } catch { return undefined; }   // (a few can't be read before the app is ready; the app reads none of them)
};
const WRAPPED = 'shiori-test:electron';
const names = Object.keys(electron).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default');
registerHooks({
  resolve(specifier, context, next) {
    if ((specifier === 'electron' || specifier === 'electron/main') && context.parentURL !== WRAPPED) return { url: WRAPPED, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== WRAPPED) return next(url, context);
    const source = `const get = globalThis.__shioriHidden;\n${names.map((name) => `export const ${name} = get(${JSON.stringify(name)});`).join('\n')}\n`
      + `export default { ${names.join(', ')} };\n`;
    return { format: 'module', source, shortCircuit: true };
  },
});

// The file SHIORI_HIDDEN_QUIT names made: the app quits as the tray's Quit has it. (Electron's main process on Windows
// reads nothing from stdin.)
const quitFile = process.env.SHIORI_HIDDEN_QUIT;
if (quitFile) {
  const watch = setInterval(() => {
    if (!require('node:fs').existsSync(quitFile)) return;
    clearInterval(watch);
    said('quitting');
    app.quit();
  }, 200);
}
