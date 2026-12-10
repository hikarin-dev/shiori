// shape.ts — a few checks to say a JSON file's shape with, each collecting what is wrong and where. The
// manifest, the index and the tester's own files are read with these. (The model is read by model.ts, which
// forgives what a later version may add.)
import type { Json } from './types.ts';

export interface Fault { at: string; says: string }
export type Check = (value: unknown, at: string, out: Fault[]) => void;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const text = (o: { max?: number; fits?: RegExp; says?: string } = {}): Check => (value, at, out) => {
  if (typeof value !== 'string' || !value) out.push({ at, says: 'is text, and not empty' });
  else if (o.max && value.length > o.max) out.push({ at, says: `is at most ${o.max} characters` });
  else if (o.fits && !o.fits.test(value)) out.push({ at, says: o.says ?? `fits ${o.fits}` });
};
export const number = (o: { min?: number; max?: number; whole?: boolean } = {}): Check => (value, at, out) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) out.push({ at, says: 'is a number' });
  else if (o.whole && !Number.isInteger(value)) out.push({ at, says: 'is a whole number' });
  else if (o.min !== undefined && value < o.min) out.push({ at, says: `is at least ${o.min}` });
  else if (o.max !== undefined && value > o.max) out.push({ at, says: `is at most ${o.max}` });
};
export const flag: Check = (value, at, out) => { if (typeof value !== 'boolean') out.push({ at, says: 'is true or false' }); };
export const exactly = (wanted: Json): Check => (value, at, out) => { if (value !== wanted) out.push({ at, says: `is ${JSON.stringify(wanted)}` }); };
export const word = (words: readonly string[]): Check => (value, at, out) => {
  if (typeof value !== 'string' || !words.includes(value)) out.push({ at, says: `is one of: ${words.join(', ')}` });
};
export const list = (item: Check, o: { min?: number; max?: number } = {}): Check => (value, at, out) => {
  if (!Array.isArray(value)) { out.push({ at, says: 'is a list' }); return; }
  if (value.length < (o.min ?? 0)) out.push({ at, says: `has at least ${o.min}` });
  if (o.max !== undefined && value.length > o.max) out.push({ at, says: `has at most ${o.max}` });
  value.forEach((entry, i) => item(entry, `${at}[${i}]`, out));
};
export const record = (entry: Check, key?: RegExp): Check => (value, at, out) => {
  if (!isObject(value)) { out.push({ at, says: 'is an object' }); return; }
  for (const [name, inner] of Object.entries(value)) {
    if (key && !key.test(name)) out.push({ at: `${at}.${name}`, says: `its name fits ${key}` });
    entry(inner, `${at}.${name}`, out);
  }
};
/** An object with these fields and no other. */
export const object = (needed: Record<string, Check>, optional: Record<string, Check> = {}): Check => (value, at, out) => {
  if (!isObject(value)) { out.push({ at, says: 'is an object' }); return; }
  const here = (name: string) => (at ? `${at}.${name}` : name);
  for (const [name, check] of Object.entries(needed)) {
    if (value[name] === undefined) out.push({ at: here(name), says: 'is needed' });
    else check(value[name], here(name), out);
  }
  for (const [name, inner] of Object.entries(value)) {
    if (name in needed) continue;
    const check = optional[name];
    if (!check) out.push({ at: here(name), says: 'is not a field of this' });
    else if (inner !== undefined) check(inner, here(name), out);
  }
};
/** Fits the first form that finds nothing wrong. Where none does, the faults of the form that found fewest. */
export const either = (...forms: Check[]): Check => (value, at, out) => {
  let least: Fault[] | null = null;
  for (const form of forms) {
    const found: Fault[] = [];
    form(value, at, found);
    if (!found.length) return;
    if (!least || found.length < least.length) least = found;
  }
  out.push(...(least ?? []));
};
export const all = (...checks: Check[]): Check => (value, at, out) => { for (const check of checks) check(value, at, out); };
/** Anything JSON can hold. */
export const json: Check = (value, at, out) => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { if (!Number.isFinite(value)) out.push({ at, says: 'is a finite number' }); return; }
  if (Array.isArray(value)) { value.forEach((entry, i) => json(entry, `${at}[${i}]`, out)); return; }
  if (isObject(value) && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [name, inner] of Object.entries(value)) json(inner, `${at}.${name}`, out);
    return;
  }
  out.push({ at, says: 'is JSON' });
};
export const faults = (check: Check, value: unknown, at = ''): Fault[] => { const out: Fault[] = []; check(value, at, out); return out; };
