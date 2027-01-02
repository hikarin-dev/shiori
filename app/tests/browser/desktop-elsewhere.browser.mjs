// desktop-elsewhere.browser.mjs — the site on a phone, its library Shiori Desktop's on a computer of the same network
// (the owner, 2026-12-29: installed from its own https address, the site is an app with no address bar, which a page
// at the computer's plain address can't be). Settings → Storage → Shiori Desktop asks for the computer's address, says
// so when nothing answers there, and once the computer allows the site shows that library and saves into it. With the
// computer off, the page says it can't be reached and takes another address. On Windows, where the app may be on the
// same computer, that is looked for first. The connection there is WebRTC, never a WebSocket: Chrome marks a secure
// page that opens one insecure, and an installed app's address bar comes back. The app's connecting link (its code
// scanned, or its /connect opened) does the same with nothing typed, and is what Firefox, which lets a secure page ask
// a plain address nothing, is taken to from the address typed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../../../desktop/server/library.js');
const { startServer: startDesktop, networkAddresses } = await import('../../../desktop/server/server.js');
const { identityIn } = await import('../../../desktop/server/identity.js');
const ip = networkAddresses()[0];
const skip = !chromePath() || (!ip && 'this computer is on no network');
const PHONE = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const firefox = [process.env.FIREFOX_PATH, 'C:/Program Files/Mozilla Firefox/firefox.exe',
  '/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox'].find((file) => file && fs.existsSync(file));
let server, origin, browser;
before(async () => { if (skip) return; ({ server, origin } = await startServer()); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

async function desktop(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-elsewhere-'));
  const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
  const tokens = new Map();
  const clients = { tokenFor: (site) => tokens.get(site) || null, siteOf: (token) => [...tokens].find(([, given]) => given === token)?.[0] || null,
    approve: async (site) => { tokens.set(site, 'site-token-0123456789abcdef'); return tokens.get(site); } };
  const start = (port = 0) => startDesktop({ library, token: 'window-token-0123456789abcdef', clients, lan: true, ports: [port],
    site: origin, identity: identityIn(path.join(dir, 'identity.json')) });
  const app = { library, server: await start(), start };
  t.after(async () => { await app.server.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return app;
}
// (A page here may reach the test's own servers alone, by their whole address: a Shiori Desktop in use on this computer
// answers on the usual ports, and would ask its owner.)
const freePort = () => new Promise((resolve) => { const held = net.createServer().listen(0, () => { const { port } = held.address(); held.close(() => resolve(port)); }); });
// (Each test a browser of its own: the site's choice of library is kept in it.)
const visitor = async (t) => { const context = await browser.createBrowserContext(); t.after(() => context.close()); return context; };
const dialog = (page, words) => until(page, (words) => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some((d) => d.textContent.includes(words)), words, { what: `the dialog "${words}"` });
const press = async (page, words) => {
  const button = await page.waitForFunction((words) => [...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].findLast((b) => b.textContent.trim().startsWith(words)), {}, words);
  await button.evaluate((b) => b.click());
};
async function type(page, address) {
  await dialog(page, 'Connect to Shiori Desktop');
  const input = await page.waitForSelector('[role="dialog"] input, [role="alertdialog"] input');
  await input.evaluate((el) => { el.focus(); el.select(); });
  await page.keyboard.type(address);
  await press(page, 'Connect');
}
const choose = async (page) => { await page.goto(`${origin}/settings#storage`, { waitUntil: 'load' }); await page.waitForSelector('#lfLocation [data-loc="desktop"]'); await page.$eval('#lfLocation [data-loc="desktop"]', (b) => b.click()); };

test('on a phone: the computer\'s address, its library, and another address once it moved', { skip }, async (t) => {
  const app = await desktop(t);
  const { port } = app.server, next = await freePort();
  const page = await openPage(await visitor(t), origin, { allow: [port, next].map((p) => `http://${ip}:${p}/`) });
  await page.setUserAgent({ userAgent: PHONE });
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  const sockets = [], cdp = await page.createCDPSession();
  cdp.on('Network.webSocketCreated', ({ url }) => { if (url.includes(ip)) sockets.push(url); });
  await cdp.send('Network.enable');

  await choose(page);
  await type(page, `${ip}:9`);
  await dialog(page, 'Can’t reach Shiori Desktop');
  await press(page, 'OK');
  await type(page, `${ip}:${port}`);
  await until(page, () => JSON.parse(localStorage.getItem('shiori:libraryLocation') ?? 'null')?.url, null, { what: 'the location kept' });
  await until(page, (url) => document.querySelector('#lfLocation')?.textContent.includes(url), `http://${ip}:${port}`, { what: 'Settings on the computer\'s library' });
  await page.evaluate(async () => { const api = await import('/app/js/api.js'); await api.meta.put({ galleryId: '1790000000999', title: { english: 'From the phone', japanese: '', pretty: '' }, tags: [], numPages: 1 }); });
  assert.equal((await app.library.metaGet('1790000000999')).title.english, 'From the phone', 'saved on the computer');

  await app.server.close();
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await dialog(page, 'Can’t reach Shiori Desktop');
  assert.ok(!(await page.evaluate(() => document.body.textContent.includes('Open Shiori Desktop'))), 'nothing to open on the phone');
  await press(page, 'Change address');
  await dialog(page, 'Connect to Shiori Desktop');
  app.server = await app.start(next);
  await type(page, `${ip}:${app.server.port}`);
  await until(page, (url) => JSON.parse(localStorage.getItem('shiori:libraryLocation')).url === url, `http://${ip}:${app.server.port}`, { what: 'the new address kept' });
  await until(page, () => !!document.querySelector('#grid') && !document.querySelector('[role="alertdialog"]'), null, { what: 'the library' });
  await until(page, () => !!JSON.parse(localStorage.getItem('shiori:libraryLocation')).certificate, null, { what: 'how the computer is known, kept' });
  assert.deepEqual(sockets, []);
});

const location = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shiori:libraryLocation') ?? 'null'));
const inLibrary = async (page, app, gid) => {
  await page.evaluate(async (gid) => { const api = await import('/app/js/api.js'); await api.meta.put({ galleryId: gid, title: { english: 'From the phone', japanese: '', pretty: '' }, tags: [], numPages: 1 }); }, gid);
  assert.equal((await app.library.metaGet(gid)).title.english, 'From the phone', 'saved on the computer');
};

test('the connecting link: asked first, connected, and followed to a new address with nothing asked', { skip }, async (t) => {
  const app = await desktop(t);
  // (Nothing asks the computer's plain address: the page is refused it.)
  const page = await openPage(await visitor(t), origin);
  const open = async () => { await page.goto('about:blank'); await page.goto(app.server.connectLink(), { waitUntil: 'load' }); };
  await open();
  await dialog(page, `${ip}:${app.server.port}`);
  assert.equal(new URL(page.url()).hash, '', 'the key not left in the address');
  await press(page, 'Cancel');
  await until(page, () => !document.querySelector('[role="alertdialog"], [role="dialog"]'), null, { what: 'the question gone' });
  assert.equal(await location(page), null);

  await open();
  await press(page, 'Connect');
  await until(page, (url) => JSON.parse(localStorage.getItem('shiori:libraryLocation') ?? 'null')?.url === url, `http://${ip}:${app.server.port}`, { what: 'the location kept' });
  await until(page, () => !!document.querySelector('#grid') && !document.querySelector('[role="alertdialog"]'), null, { what: 'the library' });
  await inLibrary(page, app, '1790000000998');

  await app.server.close();
  app.server = await app.start(await freePort());
  await open();
  await until(page, (url) => JSON.parse(localStorage.getItem('shiori:libraryLocation')).url === url, `http://${ip}:${app.server.port}`, { what: 'the new address' });
  await until(page, () => !!document.querySelector('#grid') && !document.querySelector('[role="alertdialog"]'), null, { what: 'the library there' });
  await inLibrary(page, app, '1790000000997');
  assert.deepEqual(page.refused.filter((url) => url.includes(ip)), []);
});

test('in Firefox, the address typed leads to the link and back, connected', { skip: skip || !firefox }, async (t) => {
  const app = await desktop(t);
  const other = await puppeteer.launch({ browser: 'firefox', executablePath: firefox, headless: true,
    extraPrefsFirefox: { 'general.useragent.override': 'Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0' } });
  t.after(() => other.close());
  const page = await other.newPage();
  await choose(page);
  await type(page, `${ip}:${app.server.port}`);
  await dialog(page, `${ip}:${app.server.port}`);
  await press(page, 'Connect');
  await until(page, (url) => JSON.parse(localStorage.getItem('shiori:libraryLocation') ?? 'null')?.url === url, `http://${ip}:${app.server.port}`, { what: 'the location kept' });
  await until(page, () => !!document.querySelector('#grid') && !document.querySelector('[role="alertdialog"]'), null, { what: 'the library' });
  await inLibrary(page, app, '1790000000996');
});

test('on Windows the app is looked for on this computer, then on another', { skip }, async (t) => {
  const app = await desktop(t);
  const page = await openPage(await visitor(t), origin, { allow: [`http://${ip}:${app.server.port}/`] });
  await page.setUserAgent({ userAgent: PHONE.replace('Linux; Android 10; K', 'Windows NT 10.0; Win64; x64') });
  await choose(page);
  await press(page, 'Continue');
  await dialog(page, 'Shiori Desktop isn’t running');
  assert.ok(page.refused.length > 0 && page.refused.every((url) => url.startsWith('http://127.0.0.1:')), 'only this computer was asked');
  await press(page, 'On another computer');
  await type(page, `${ip}:${app.server.port}`);
  await until(page, (url) => document.querySelector('#lfLocation')?.textContent.includes(url), `http://${ip}:${app.server.port}`, { what: 'Settings on the computer\'s library' });
});
