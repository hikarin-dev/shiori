// specimens.mjs — what the component tests share: /components opened in Chrome, a specimen found by
// its tags (data-specimen, data-variant, data-specimen-state: src/routes/specimens/), and the layout checks
// every component is held to.
import { openPage, until } from './harness.mjs';

export async function componentsPage(t, browser, origin, viewport) {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const page = await openPage(browser, origin);
  t.after(() => page.close());
  if (viewport) await page.setViewport(viewport);
  await page.goto(`${origin}/components`, { waitUntil: 'load' });
  await until(page, () => document.title === 'Shiori — Components' && !!document.querySelector('[data-specimen]'), undefined, { what: 'the components page' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

export const spec = (shape, variant, state = 'rest') => `[data-specimen="${shape}"][data-variant="${variant}"][data-specimen-state="${state}"]`;

// The page's tokens as the browser computes them, to compare a look with (a colour as rgb(), a length in
// px): `{ name: '--token' }` for a colour, `{ name: ['width', '--token'] }` for another property's value.
export const tokens = (page, names) => page.evaluate((names) => {
  const probe = document.body.appendChild(document.createElement('div'));
  const out = {};
  for (const [name, want] of Object.entries(names)) {
    const [property, token] = Array.isArray(want) ? want : ['color', want];
    probe.style.cssText = `position:absolute;${property}:var(${token})`;
    out[name] = getComputedStyle(probe).getPropertyValue(property);
  }
  probe.remove();
  return out;
}, names);

// Puts a specimen in the middle of the window and gives its centre.
export async function centreOf(page, selector) {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
  if (!box) throw new Error(`no ${selector}`);
  return box;
}

// The box of each element matched, exact.
export const boxes = (page, selector) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
  const r = el.getBoundingClientRect();
  return [r.left, r.top, r.width, r.height];
}), selector);

// Rule 11: nothing that holds text fades or moves by opacity or transform (or a filter, which lifts it
// onto a layer as they do). Every element under
// `root` (selector) that has text of its own: the properties it transitions or animates.
export const textMotion = (page, selector) => page.evaluate((sel) => {
  const bad = [];
  for (const root of document.querySelectorAll(sel)) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      for (const node of [el, ...ancestors(el, root)]) {
        const s = getComputedStyle(node);
        const props = s.transitionProperty.split(',').map((p) => p.trim());
        const durations = s.transitionDuration.split(',').map((d) => parseFloat(d));
        props.forEach((p, i) => { if ((p === 'all' || p === 'opacity' || p === 'transform' || p === 'translate' || p === 'scale' || p === 'filter') && (durations[i] ?? durations[0]) > 0) bad.push(`${node.localName}.${node.className}: ${p}`); });
        for (const name of s.animationName.split(',').map((n) => n.trim()).filter((n) => n !== 'none')) {
          if (lifts(name)) bad.push(`${node.localName}.${node.className}: animation ${name}`);
        }
      }
    }
  }
  return [...new Set(bad)];
  // Whether the keyframes of that name set a property that lifts text (one not found counts as doing
  // so). An animation that sets none of them moves and fades nothing: corner-clear's `scrolls` is a
  // number that says a box scrolls (scroll-box.css).
  function lifts(name) {
    const LIFT = ['opacity', 'transform', 'translate', 'scale', 'rotate', 'filter'];
    const found = [];
    const walk = (rules) => { for (const rule of rules) { if (rule instanceof CSSKeyframesRule) { if (rule.name === name) found.push(rule); } else if (rule.cssRules) walk(rule.cssRules); } };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* another origin's */ } }
    return !found.length || found.some((rule) => [...rule.cssRules].some((frame) => [...frame.style].some((property) => LIFT.includes(property))));
  }
  function ancestors(el, root) { const out = []; let n = el.parentElement; while (n && n !== root.parentElement) { out.push(n); n = n.parentElement; } return out; }
}, selector);
