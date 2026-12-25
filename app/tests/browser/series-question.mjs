// series-question.mjs — a series' Download question as a test reads and answers it (src/lib/gallery-actions.ts
// askSeriesDownload): its dropdowns by name (version, chapters, quality).
import { until } from './harness.mjs';

const LIST = '[data-slot="select-list"][data-open]';
const trigger = (name) => `[data-notice="dialog"] [data-list="${name}"] [data-slot="select-trigger"]`;

/** Each dropdown of the open question ({ name: [what is picked, the line under it, unavailable] }), once it can be picked from. */
export const lists = (page) => until(page, () => {
  const box = document.querySelector('[data-notice="dialog"]'), all = box ? [...box.querySelectorAll('[data-list]')] : [];
  return all.length > 0 && !box.hasAttribute('aria-busy') && Object.fromEntries(all.map((l) => { const b = l.querySelector('[data-slot="select-trigger"]');
    return [l.dataset.list, [b.textContent, l.querySelector('p')?.textContent ?? null, b.disabled || b.hasAttribute('data-disabled')]]; }));
}, null, { what: 'the question\'s dropdowns' });

async function open(page, name) {
  await until(page, (at) => { const b = document.querySelector(at); return !!b && !b.disabled && !b.hasAttribute('data-disabled'); }, trigger(name), { what: `the ${name} to pick from` });
  await page.click(trigger(name));
  await until(page, (list) => !!document.querySelector(list), LIST, { what: `the ${name} listed` });
}
const shut = (page) => until(page, (list) => !document.querySelector(`${list}, [data-slot="select-trigger"][data-unrolled]`), LIST, { what: 'the list gone' });

/** What dropdown `name` lists: [its words, unavailable]. */
export async function options(page, name) {
  await open(page, name);
  const all = await page.$$eval(`${LIST} [role="option"]`, (os) => os.map((o) => [o.innerText.replace(/\s+/g, ' ').trim(), o.hasAttribute('data-disabled')]));
  await page.keyboard.press('Escape');
  await shut(page);
  return all;
}

/** The option of dropdown `name` that starts with `text` picked. */
export async function pickIn(page, name, text) {
  await open(page, name);
  await page.$$eval(`${LIST} [role="option"]`, (os, text) => os.find((o) => o.textContent.startsWith(text)).click(), text);
  await shut(page);
}
