// settings-account.browser.mjs — Settings → Translation's Account row (src/routes/settings/account.tsx)
// against a stand-in account service and a stand-in translation server, each on a port of its own
// (stand-in-accounts.mjs, stand-in-translator.mjs); the harness refuses any other address, so nothing
// reaches the real ones.
//
//   - Not linked: Link account and Create account, and the account service not asked anything.
//   - Linking: the code and the page to approve it on; approved, the server's address and the device's
//     key are stored as a change of the panel's fields is, the connection is checked with them, and
//     the row says whose account. Unlink gives the key up and takes both out again.
//   - Turned down, cancelled, the account service not answering, too many requests: said, and nothing
//     stored. A key removed on the account's side shows as not linked; a key typed in by hand shows
//     as linked.
//   - The phone form: the row's buttons under its words, one under the other, the main one first.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { startTranslator } from './stand-in-translator.mjs';
import { startAccounts } from './stand-in-accounts.mjs';

let server, origin, browser, tr, acct;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  tr = await startTranslator();
  acct = await startAccounts({ serverUrl: tr.origin });
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); await tr?.close(); await acct?.close(); });

const skip = (t) => { if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return true; } return false; };

// Settings' Translation panel, with `storage` (raw localStorage values by key) set before it loads.
async function open(t, { storage = {}, viewport } = {}) {
  acct.state.requests.length = 0; acct.state.online = true; acct.state.limited = false; acct.state.pending.clear();
  const page = await openPage(browser, origin, { allow: [tr.origin, acct.origin] });
  t.after(() => page.close().catch(() => {}));
  if (viewport) await page.setViewport(viewport);
  await page.evaluateOnNewDocument((storage) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    for (const key of Object.keys(localStorage)) if (key.startsWith('shiori:') || key === 'shiori-lang') localStorage.removeItem(key);
    for (const [key, raw] of Object.entries(storage)) localStorage.setItem(key, raw);
  }, { 'shiori:translateAccountSite': JSON.stringify(acct.site), ...storage });
  await page.goto(`${origin}/settings`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('navTranslation'), null, { what: 'Settings' });
  await page.click('#navTranslation');
  await until(page, () => document.getElementById('panelTranslation').classList.contains('active') && !!document.getElementById('translateAccountRow'), null, { what: 'the Account row' });
  return page;
}
const row = (page) => page.evaluate(() => {
  const el = document.getElementById('translateAccountRow');
  return { state: el.dataset.state, text: el.querySelector('[data-slot="setting-control"]').previousElementSibling.textContent.replace(/\s+/g, ' ').trim(),
    buttons: [...el.querySelectorAll('[data-slot="setting-control"] a, [data-slot="setting-control"] button')].map((b) => [b.textContent.trim(), b.getAttribute('href')]) };
});
const inState = (page, state) => until(page, (state) => document.getElementById('translateAccountRow').dataset.state === state, state, { what: `the row ${state}` });
const stored = (page, key = 'translateSettings') => page.evaluate((key) => JSON.parse(localStorage.getItem(`shiori:${key}`)), key);
const status = (page) => page.$eval('#translateServerStatus', (el) => el.textContent.trim());
const said = (page, text) => until(page, (text) => { const el = document.getElementById('translateServerStatus'); return el.hasAttribute('data-shown') && el.textContent.trim() === text; }, text, { what: `the status "${text}"` });
const linkedAs = (key, name = 'jane@example.org') => {
  acct.state.keys.set(key, name);
  return { 'shiori:translateSettings': JSON.stringify({ serverUrl: tr.origin, serverToken: key }), 'shiori:translateAccount': JSON.stringify({ name, serverUrl: tr.origin }) };
};

test('not linked: Link account and Create account, and the account service is asked nothing', async (t) => {
  if (skip(t)) return;
  const page = await open(t);
  assert.deepEqual(await row(page), { state: 'unlinked', text: 'Shiori Translate accountLink your account to translate with Shiori Translate.',
    buttons: [['Create account', `${acct.site}/login`], ['Link account', null]] });
  assert.deepEqual(await page.$eval('#accountCreateBtn', (a) => [a.target, a.rel]), ['_blank', 'noopener noreferrer']);
  // The row is the section's first, ruled off from the address under it as that one is from the token's.
  assert.deepEqual(await page.evaluate(() => {
    const row = document.getElementById('translateAccountRow'), under = row.nextElementSibling, last = under.nextElementSibling;
    const rule = (el, side) => [getComputedStyle(el)[`border${side}Width`], getComputedStyle(el)[`border${side}Color`]];
    return { under: !!under.querySelector('#translateServerInput'), same: JSON.stringify(rule(row, 'Bottom')) === JSON.stringify(rule(last, 'Top')), width: rule(row, 'Bottom')[0] };
  }), { under: true, same: true, width: '1px' });
  assert.deepEqual(acct.state.requests, []);
  assert.deepEqual(page.problems, []);
});

test('linking: the code to approve, then the address and the key stored, the connection checked, the account named; Unlink undoes it', async (t) => {
  if (skip(t)) return;
  const page = await open(t);
  tr.state.requests.length = 0;
  await page.click('#accountLinkBtn');
  await inState(page, 'linking');
  const asking = await row(page);
  assert.deepEqual(asking, { state: 'linking', text: 'Shiori Translate accountApprove this code in your browser: TEST-2001',
    buttons: [['Cancel', null], ['Open approval page', `${acct.site}/link?code=TEST-2001`]] });
  assert.match(acct.asked('/link/start')[0].body.device, /^Chrome on \w+/);
  assert.equal(await stored(page), null, 'nothing stored while it waits');

  const key = acct.approve();
  await inState(page, 'linked');
  assert.deepEqual(await row(page), { state: 'linked', text: 'Shiori Translate accountLinked as jane@example.org.', buttons: [['Unlink', null], ['Manage account', acct.site]] });
  assert.equal(await status(page), 'Account linked.');
  const settings = await stored(page);
  assert.deepEqual([settings.serverUrl, settings.serverToken], [tr.origin, key]);
  assert.deepEqual(await stored(page, 'translateAccount'), { name: 'jane@example.org', serverUrl: tr.origin });
  // The panel's own fields show them, and the server was asked with the key.
  assert.deepEqual(await page.evaluate(() => [document.getElementById('translateServerInput').value, document.getElementById('translateTokenInput').value]), [tr.origin, key]);
  await until(page, () => document.getElementById('translateStatusBadge').dataset.state === 'online', null, { what: 'the server online' });
  assert.ok(tr.state.requests.some((r) => r.path === '/stats' && r.token === key));
  const polls = acct.asked('/link/poll').length;

  // The page again: linked from what is stored, the name there at once.
  await page.reload({ waitUntil: 'load' });
  await page.click('#navTranslation');
  await inState(page, 'linked');
  assert.equal((await row(page)).text, 'Shiori Translate accountLinked as jane@example.org.');
  assert.equal(acct.asked('/link/poll').length, polls, 'no more asking once approved');

  await page.click('#accountUnlinkBtn');
  await inState(page, 'unlinked');
  assert.equal(await status(page), 'Account unlinked.');
  const after = await stored(page);
  assert.deepEqual([after.serverUrl, after.serverToken], ['http://127.0.0.1:5003', ''], 'the address back to none (stored as the default), the token gone');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('translateServerInput').value, document.getElementById('translateTokenInput').value]), ['', '']);
  assert.equal(await stored(page, 'translateAccount'), null);
  for (let i = 0; i < 50 && !acct.asked('/link/revoke').length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(acct.asked('/link/revoke').map((r) => r.key), [key]);
  assert.equal(acct.state.keys.has(key), false);
  assert.deepEqual(page.problems, []);
});

test('turned down, cancelled, too many, or no answer: said, and nothing stored', async (t) => {
  if (skip(t)) return;
  const page = await open(t);

  await page.click('#accountLinkBtn'); await inState(page, 'linking');
  acct.deny();
  await inState(page, 'unlinked');
  assert.equal(await status(page), 'The request was declined.');

  // Cancelled: back as it was, no more asking, nothing said of it.
  await new Promise((r) => setTimeout(r, 2600));   // (the last status gone)
  await page.click('#accountLinkBtn'); await inState(page, 'linking');
  await page.click('#accountCancelBtn');
  await inState(page, 'unlinked');
  const polls = acct.asked('/link/poll').length;
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(acct.asked('/link/poll').length, polls);
  assert.equal(await page.$eval('#translateServerStatus', (el) => el.hasAttribute('data-shown')), false, 'no status shown');

  acct.state.limited = true;
  await page.click('#accountLinkBtn');
  await said(page, 'Too many attempts. Try again later.');
  acct.state.limited = false;
  acct.state.online = false;
  await new Promise((r) => setTimeout(r, 2600));
  await page.click('#accountLinkBtn');
  await said(page, 'Couldn’t reach Shiori Translate. Try again.');
  assert.equal((await row(page)).state, 'unlinked');
  assert.equal(await stored(page), null);
  assert.equal(await page.$eval('#accountLinkBtn', (b) => b.disabled), false, 'to be tried again');
});

test('a key removed on the account shows as not linked; a key typed in by hand shows as linked', async (t) => {
  if (skip(t)) return;
  // Removed: the stored key is no longer one the account service knows.
  const removed = linkedAs('shiori_removed');
  acct.state.keys.delete('shiori_removed');
  const page = await open(t, { storage: removed });
  await inState(page, 'unlinked');
  assert.deepEqual(acct.asked('/me').map((r) => r.key), ['shiori_removed']);
  assert.equal((await stored(page)).serverToken, 'shiori_removed', 'what is stored is left as it is');

  // The account service not answering takes nothing away: linked, by the name kept.
  const kept = linkedAs('shiori_kept');
  const offline = await open(t, { storage: kept });
  acct.state.online = false;
  await offline.reload({ waitUntil: 'load' });
  await offline.click('#navTranslation');
  await inState(offline, 'linked');
  assert.equal((await row(offline)).text, 'Shiori Translate accountLinked as jane@example.org.');

  // Typed in: a key made on the account page, pasted into the token box.
  const typed = await open(t, { storage: { 'shiori:translateSettings': JSON.stringify({ serverUrl: tr.origin }) } });
  acct.state.keys.set('shiori_typed', 'john@example.org');
  assert.equal((await row(typed)).state, 'unlinked');
  await typed.click('#translateTokenInput');
  await typed.keyboard.type('shiori_typed');
  assert.equal((await row(typed)).state, 'unlinked', 'not while it is being typed');
  assert.deepEqual(acct.asked('/me'), []);
  await typed.keyboard.press('Tab');
  await until(typed, () => document.getElementById('accountName')?.textContent === 'Linked as john@example.org.', null, { what: 'the typed key named' });
  // A token that is not an account's key is no link, and the account service hears nothing of it.
  const other = await open(t, { storage: { 'shiori:translateSettings': JSON.stringify({ serverUrl: tr.origin, serverToken: 'a-shared-token' }) } });
  assert.equal((await row(other)).state, 'unlinked');
  assert.deepEqual(acct.state.requests, []);
});

test('the phone form: the buttons under the words, one under the other, the main one first', async (t) => {
  if (skip(t)) return;
  for (const storage of [{}, linkedAs('shiori_phone', 'a.rather.long.address.of.someone@a-long-domain.example.org')]) {
    const page = await open(t, { storage, viewport: { width: 390, height: 844, hasTouch: true, isMobile: true } });
    if (storage['shiori:translateSettings']) await inState(page, 'linked');
    const box = await page.evaluate(() => {
      const el = document.getElementById('translateAccountRow'), r = (x) => { const b = x.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height }; };
      const words = el.firstElementChild, buttons = [...el.querySelectorAll('[data-slot="setting-control"] a, [data-slot="setting-control"] button')];
      return { row: r(el), words: r(words), buttons: buttons.map(r), wide: document.documentElement.scrollWidth > innerWidth, inner: innerWidth };
    });
    assert.equal(box.inner, 390);
    assert.equal(box.wide, false, 'no sideways scroll');
    for (const b of box.buttons) {
      assert.ok(b.top >= box.words.bottom, 'under the words');
      assert.ok(b.left >= box.row.left && b.right <= box.row.right + 0.01, 'inside the row');
      assert.equal(b.height, 36, "the height of Settings' buttons");
    }
    // One under the other, each as wide as the words; the main one (the last in the wide form) first.
    assert.equal(box.buttons.length, 2);
    const [second, main] = box.buttons;
    assert.ok(main.bottom <= second.top, 'the main button first');
    for (const b of box.buttons) assert.deepEqual([b.left, b.right], [box.words.left, box.words.right]);
  }
});
