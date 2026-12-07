// ui-dialog.browser.mjs — Dialog (src/components/ui/dialog.tsx) as /components shows it: the nine
// shapes at their widths with one set of sizes per layout (S16, F26–F29), and a working dialog: it
// traps focus and gives it back, Escape and the backdrop close it, the page and its scrollbar stay
// where they are, the box is centred by layout and never moves after its first frame (also with the
// CPU slowed six times), and a second dialog opened over it is the only one a key or a press closes.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, until } from './harness.mjs';
import { componentsPage, spec, centreOf, textMotion, tokens } from './specimens.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const OUTER = '[data-specimen-dialog="outer"]', INNER = '[data-specimen-dialog="inner"]';

// The look's figures are its tokens (v1.4.2: every theme, Classic too, rounds a dialog by --radius-12, sets
// type half a pixel larger, draws its line in --input and its shadow in its own tone, --shadow-color),
// held as the page computes them.
test('the shapes: widths, one frame, one title, the sizes of each layout', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const tk = await tokens(page, { radius: ['width', '--radius-12'], frame: '--input', ground: '--popover', shade: '--shadow-color', title: ['font-size', '--text-15'], note: ['font-size', '--text-11'] });
  const rounding = parseFloat(tk.radius);
  const look = (sel) => page.$eval(sel, (el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    const title = el.querySelector('[data-slot="dialog-title"]'), ts = getComputedStyle(title);
    const part = (slot) => { const p = el.querySelector(`[data-slot="${slot}"]`); return p ? +p.getBoundingClientRect().height.toFixed(2) : null; };
    const shadow = s.boxShadow.split(/,(?![^(]*\))/).map((x) => x.trim()).filter((x) => x !== 'rgba(0, 0, 0, 0) 0px 0px 0px 0px').join(', ');
    const contents = el.querySelector(':scope > [data-slot="dialog-contents"]');
    return { w: r.width, pad: s.padding, contents: contents && getComputedStyle(contents).padding, radius: s.borderTopLeftRadius, frame: s.borderTopColor, ground: s.backgroundColor, shadow,
      title: [ts.fontSize, ts.fontWeight, ts.lineHeight], header: part('dialog-header'), footer: part('dialog-footer'), transform: s.transform };
  });
  const widths = { 'notice-dialog/simple': 440, 'notice-ask/simple': 440, 'notice-ask/operation': 480, 'modal-box/simple': 340, 'modal-box/filter': 620,
    'settings-dialog/sectioned': 440, 'settings-dialog/close': 760, 'reader-settings/sectioned': 480, 'keys/simple': 440, 'pp-dialog/sectioned': 760, 'feedback/simple': 960 };
  for (const [id, w] of Object.entries(widths)) {
    const [shape, variant] = id.split('/');
    const l = await look(spec(shape, variant));
    assert.equal(l.w, w, id);
    assert.equal(l.radius, tk.radius, id);
    assert.equal(l.frame, tk.frame, id);
    assert.equal(l.ground, tk.ground, id);
    assert.equal(l.shadow, `${tk.shade} 0px 20px 50px 0px`, id);          // F26
    assert.deepEqual(l.title, [tk.title, '700', '20px'], id);             // F28
    assert.equal(l.transform, 'none', id);
    if (l.pad === '0px') {
      // Sectioned: the header 16 20 round a 20px title (52, its rule under), the footer 13 20 round a 36px button.
      assert.ok(l.header === 53 || l.header > 53, `${id} header ${l.header}`);
      if (l.footer != null) assert.equal(l.footer, 63, id);
    } else {
      // S16, 20px at the sides; at the ends the larger of 20 and the rounding (the owner, 2026-12-05): the
      // frame's line and its own space reach the rounding, the contents keep the rest, never less than the
      // 2px a focus ring needs (taken from the frame's then).
      const contents = Math.max(2, 21 - rounding);
      assert.deepEqual([l.pad, l.contents], [`${Math.max(rounding - 1, 20) - contents}px 0px`, `${contents}px 20px`], id);
    }
  }
  // The settings dialog with a description: 16 + 20 + 4 + the description's line (1.5 of --text-11) + 16 and its rule.
  assert.equal((await look(spec('settings-dialog', 'sectioned'))).header, 16 + 20 + 4 + 1.5 * parseFloat(tk.note) + 16 + 1);
  // The corner close (F29): a borderless 28px button with its icon alone at 16, named.
  const close = await page.$eval(`${spec('feedback', 'simple')} [data-slot="dialog-close"]`, (el) => [el.getAttribute('aria-label'), el.getBoundingClientRect().width, el.querySelector('svg').getBoundingClientRect().width]);
  assert.deepEqual(close, ['Close', 28, 16]);
  assert.deepEqual(await textMotion(page, '[data-section="dialog"]'), []);
  assert.deepEqual(page.problems, []);
});

// The owner (2026-11-26): the scrollbar "limited" to the straight part of a dialog's side, out of the
// "curve part", and the browser's own bar, not one drawn to look like it. The browser draws a box's
// scrollbar the whole height of the box that scrolls, so the measure is that box: in a window too
// short for a dialog, what scrolls in it starts and ends at least the frame's rounding from the
// frame's top and bottom, and the frame itself does not scroll. Two windows: 170px, where most
// dialogs scroll, and 220, where a sectioned one's header, body room and footer (180px in a look
// rounded by 26px, as every theme's since v1.4.2) fit: in a window shorter than those the footer is cut
// by the frame whatever scrolls, and such a dialog is measured in the taller window alone.
test('what scrolls in a dialog stops where its corners begin to curve, so the browser\'s scrollbar keeps to the straight side', async (t) => {
  const page = await componentsPage(t, browser, origin, { width: 1280, height: 170 });
  if (!page) return;
  const read = () => page.evaluate(() => [...document.querySelectorAll('[data-slot="dialog"][data-specimen]')].filter((frame) => {
    const f = frame.getBoundingClientRect();
    return [...frame.children].every((part) => part.getBoundingClientRect().bottom <= f.bottom + 0.01);
  }).map((frame) => {
    const f = frame.getBoundingClientRect(), fs = getComputedStyle(frame);
    const scrollers = [frame, ...frame.querySelectorAll('*')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
      .map((el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); const track = getComputedStyle(el, '::-webkit-scrollbar-track'); return { slot: el.dataset.slot, fromTop: r.top + parseFloat(s.borderTopWidth) - f.top, fromBottom: f.bottom - (r.bottom - parseFloat(s.borderBottomWidth)), atSide: f.right - r.right < 2, trackTop: parseFloat(track.marginTop) || 0, trackBottom: parseFloat(track.marginBottom) || 0 }; });
    return { id: `${frame.dataset.specimen}/${frame.dataset.variant}`, layout: frame.dataset.layout, radius: [parseFloat(fs.borderTopRightRadius), parseFloat(fs.borderBottomRightRadius)], frameScrolls: /auto|scroll/.test(fs.overflowY), scrollers };
  }));
  const shapes = await read();
  await page.setViewport({ width: 1280, height: 220 });
  await until(page, () => innerHeight === 220);
  const taller = await read();
  shapes.push(...taller.filter((s) => !shapes.some((x) => x.id === s.id)));
  const scrolling = shapes.filter((s) => s.scrollers.length);
  assert.ok(scrolling.filter((s) => s.layout === 'simple').length >= 4 && scrolling.some((s) => s.layout === 'sectioned'), `dialogs of both layouts scroll in these windows: ${scrolling.map((s) => s.id)}`);
  for (const s of shapes) {
    assert.equal(s.frameScrolls, false, `${s.id}: the frame does not scroll`);
    // The bar keeps out of the curve; the box itself reaches no further into it than a focus ring's 2px, its
    // bar's track shortened as much (a simple dialog's contents in a rounder look: dialog.tsx).
    for (const box of s.scrollers.filter((b) => b.atSide)) {
      assert.ok(box.fromTop + box.trackTop >= s.radius[0] && box.fromTop >= s.radius[0] - 2, `${s.id} ${box.slot}: ${box.fromTop}px from the top, its bar ${box.trackTop}px further, the rounding ${s.radius[0]}`);
      assert.ok(box.fromBottom + box.trackBottom >= s.radius[1] && box.fromBottom >= s.radius[1] - 2, `${s.id} ${box.slot}: ${box.fromBottom}px from the bottom, its bar ${box.trackBottom}px further, the rounding ${s.radius[1]}`);
    }
  }
  // A simple dialog's contents: the rounding off each end (the rest of its 20px goes with what scrolls), less what
  // a focus ring needs of the 2px where the rounding leaves it none.
  for (const s of scrolling.filter((x) => x.layout === 'simple')) {
    const end = Math.max(s.radius[0], 21) - Math.max(2, 21 - s.radius[0]);
    assert.deepEqual(s.scrollers.map((b) => [b.slot, b.fromTop, b.fromBottom]), [['dialog-contents', end, end]], s.id);
  }
  assert.deepEqual(page.problems, []);
});

// The owner (2026-12-07): a notice's buttons, reached by Tab, had their ring cut off at the bottom. The
// keyboard ring (document.css) reaches 1px past a control, and a box that scrolls or clips cuts what
// passes its edge: every control in a dialog keeps that 1px inside each such box round it, in every
// look (a theme's rounder dialog left its contents no room of their own).
test('a control\'s focus ring is never cut by the dialog it is in, in every look', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  for (const theme of [null, 'classic', 'marshmallow', 'mochi']) {
    if (theme) {
      await page.evaluate((name) => localStorage.setItem('shiori-theme', name), theme);
      await page.reload({ waitUntil: 'load' });
      await until(page, (name) => document.documentElement.dataset.theme === name && !!document.querySelector('[data-slot="dialog"][data-specimen]'), theme, { what: `the components page in ${theme}` });
      await page.evaluate(() => document.fonts.ready);
    }
    const cut = await page.evaluate(() => {
      const CONTROLS = 'button, a[href], input, select, textarea, summary, [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="slider"], [tabindex]:not([tabindex="-1"])';
      const out = [];
      for (const frame of document.querySelectorAll('[data-slot="dialog"][data-specimen]')) {
        for (const el of frame.querySelectorAll(CONTROLS)) {
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          if (r.width < 2 || r.height < 2 || s.visibility !== 'visible' || s.opacity === '0' || el.tabIndex < 0) continue;
          for (let box = el.parentElement; box && frame.contains(box); box = box.parentElement) {
            const bs = getComputedStyle(box);
            if (bs.overflowX === 'visible' && bs.overflowY === 'visible') continue;
            const b = box.getBoundingClientRect(), l = b.left + box.clientLeft, top = b.top + box.clientTop, right = l + box.clientWidth, bottom = top + box.clientHeight;
            if (r.left < l - 0.5 || r.right > right + 0.5 || r.top < top - 0.5 || r.bottom > bottom + 0.5) break;   // scrolled out or cut itself
            const sides = [r.left - 1 < l - 0.01 && 'left', r.right + 1 > right + 0.01 && 'right', r.top - 1 < top - 0.01 && 'top', r.bottom + 1 > bottom + 0.01 && 'bottom'].filter(Boolean);
            if (sides.length) { out.push(`${frame.dataset.specimen}/${frame.dataset.variant}: "${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 30)}" at its ${sides.join(', ')} by ${box.dataset.slot || box.className}`); break; }
          }
        }
      }
      return out;
    });
    assert.deepEqual(cut, [], theme ?? 'the first look');
  }
  assert.deepEqual(page.problems, []);
});

test('a working dialog: focus, Escape, the backdrop, the page held still, a dialog over it', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const pageState = () => page.evaluate(() => [document.documentElement.clientWidth, getComputedStyle(document.body).paddingRight, getComputedStyle(document.body).overflow, getComputedStyle(document.documentElement).overflow, scrollY]);
  const trigger = '[data-specimen-open="dialog"]';
  const at = await centreOf(page, trigger);
  const before = await pageState();
  await page.mouse.click(at.x, at.y);
  await page.waitForSelector(OUTER);
  // The page keeps its scrollbar and its place.
  assert.deepEqual(await pageState(), before);
  // Centred by layout: no transform, the box in the middle of the room left of the scrollbar.
  const placed = await page.$eval(OUTER, (el) => { const r = el.getBoundingClientRect(); return [getComputedStyle(el).transform, Math.abs((r.left + r.right) / 2 - document.documentElement.clientWidth / 2) < 1, Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 1]; });
  assert.deepEqual(placed, ['none', true, true]);
  // Focus is inside and stays inside.
  // (Read a frame after each key: Base UI's focus guards hand focus on within one.)
  const inside = () => page.evaluate((sel) => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(!!document.querySelector(sel)?.contains(document.activeElement))))), OUTER);
  assert.ok(await inside());
  for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); assert.ok(await inside(), `Tab ${i}`); }
  // A wheel over the backdrop doesn't scroll the page.
  await page.mouse.move(30, 450);
  await page.mouse.wheel({ deltaY: 400 });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await page.evaluate(() => scrollY), before[4]);
  // Escape closes it and gives focus back to the button that opened it.
  await page.keyboard.press('Escape');
  await until(page, (sel) => !document.querySelector(sel), OUTER, { what: 'the dialog closed' });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.specimenOpen), 'dialog');
  // A press on the backdrop closes it too.
  await page.mouse.click(at.x, at.y);
  await page.waitForSelector(OUTER);
  await page.mouse.click(30, 450);
  await until(page, (sel) => !document.querySelector(sel), OUTER, { what: 'the dialog closed by the backdrop' });

  // A dialog over it: its own backdrop on top; Escape and its backdrop close it alone.
  await page.mouse.click(at.x, at.y);
  await page.waitForSelector(OUTER);
  await page.click('[data-specimen-open="inner"]');
  await page.waitForSelector(INNER);
  const stack = await page.evaluate(() => [...document.querySelectorAll('[data-slot="dialog-backdrop"]')].map((b) => getComputedStyle(b).zIndex));
  assert.deepEqual(stack, ['400', '10001']);
  assert.ok(await page.evaluate((sel) => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector(sel).contains(document.activeElement))))), INNER));
  await page.keyboard.press('Escape');
  await until(page, (sel) => !document.querySelector(sel), INNER, { what: 'the inner dialog closed' });
  assert.ok(await page.$(OUTER), 'the outer dialog stays');
  await page.click('[data-specimen-open="inner"]');
  await page.waitForSelector(INNER);
  await page.mouse.click(30, 450);
  await until(page, (sel) => !document.querySelector(sel), INNER, { what: 'the inner dialog closed by its backdrop' });
  assert.ok(await page.$(OUTER), 'the outer dialog stays after a press on the inner one\'s backdrop');
  await page.keyboard.press('Escape');
  await until(page, (sel) => !document.querySelector(sel), OUTER, { what: 'the outer dialog closed' });
  assert.deepEqual(page.problems, []);
});

// The over layer (page properties, feedback): over what the reader's own chrome and settings reach
// (430: the reader settings' picker), under a notice asked while it shows.
test('a dialog on the over layer: over the reader\'s own layers, a notice over it', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const box = '[data-specimen-dialog="over"]';
  await page.evaluate(() => {
    const chrome = Object.assign(document.createElement('div'), { id: 'at-430' });
    chrome.style.cssText = 'position:fixed;inset:0 auto auto 0;width:200px;height:200px;z-index:430';
    document.body.append(chrome);
  });
  await page.click('[data-specimen-open="over"]');
  await page.waitForSelector(box);
  const z = await page.$eval(box, (el) => getComputedStyle(el.closest('[data-slot="dialog-viewport"]')).zIndex);
  assert.equal(z, '440');
  assert.equal(await page.evaluate(() => document.elementFromPoint(100, 100)?.id), '', 'the layer it is centred in is over what stands at 430');
  assert.ok(await page.evaluate(() => !!document.elementFromPoint(100, 100)?.closest('[data-slot="dialog-viewport"]')));
  await page.evaluate(async () => { (await import('/app/js/notice.js')).alertDialog({ title: 'Over it' }); });
  await page.waitForSelector('[data-notice="dialog"]');
  const top = await page.$eval('[data-notice="dialog"]', (el) => { const r = el.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + 10)?.closest('[data-notice="dialog"]'); });
  assert.ok(top, 'the notice is on top');
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the notice closed' });
  assert.ok(await page.$(box), 'the dialog stays');
  await page.keyboard.press('Escape');
  await until(page, (sel) => !document.querySelector(sel), box, { what: 'the dialog closed' });
  assert.deepEqual(page.problems, []);
});

test('the box never moves or grows after its first frame, with the CPU six times slower', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  try {
    await centreOf(page, '[data-specimen-open="dialog"]');
    const frames = await page.evaluate((sel) => new Promise((resolve) => {
      const seen = [];
      const tick = () => {
        const el = document.querySelector(sel);
        if (el) { const r = el.getBoundingClientRect(); seen.push([r.top, r.height, r.width]); }
        if (seen.length < 20) requestAnimationFrame(tick); else resolve(seen);
      };
      document.querySelector('[data-specimen-open="dialog"]').click();
      requestAnimationFrame(tick);
    }), OUTER);
    assert.ok(frames.length === 20);
    for (const f of frames) assert.deepEqual(f, frames[0]);
  } finally { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); }
  assert.deepEqual(page.problems, []);
});
