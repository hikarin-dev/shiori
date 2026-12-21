// templates.ts — refs as text with holes (package.md, Refs): a ref's parts, its page's address, the addresses
// that are its page, its short id, and the key its stored pages are kept under.
//
// A hole is `{name}` or `{name:8}` (the first 8 characters). A name is `ref`, a part named in the ref's
// `shape`, `home`, or a name of the source's own: something the site needs beside the ref, which travels with
// it as "kept". A stored page's key may also name a value its gallery keeps: `{extra.name}`.
import type { Json, Manifest, Read, RefRule } from './types.ts';

const HOLE = /\{([a-z][A-Za-z0-9]*|extra\.[A-Za-z_][A-Za-z0-9_]*)(?::([1-9][0-9]?))?\}/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface Hole { name: string; take?: number }
/** A template's holes, in order. */
export function holes(template: string): Hole[] {
  return [...template.matchAll(HOLE)].map((m) => ({ name: m[1]!, ...(m[2] ? { take: Number(m[2]) } : {}) }));
}
/** What is wrong with a template, or null: every brace is a well-made hole. */
export function templateFault(template: unknown): string | null {
  if (typeof template !== 'string' || !template) return 'a template is text';
  return /[{}]/.test(template.replace(HOLE, '')) ? 'a hole is {name} or {name:8}' : null;
}

/** A template with its holes filled. Null where a value it names is missing. */
export function fill(template: string, values: Record<string, string>): string | null {
  let missing = false;
  const text = template.replace(HOLE, (_all, name: string, take?: string) => {
    const value = values[name];
    if (value === undefined) { missing = true; return ''; }
    return take ? [...value].slice(0, Number(take)).join('') : value;
  });
  return missing ? null : text;
}

/** A ref's parts by its rule's `shape`, with `ref` itself. Null where the ref isn't of that shape. */
export function refParts(rule: RefRule, ref: string): Record<string, string> | null {
  if (!rule.shape) return { ref };
  const names = holes(rule.shape).map((h) => h.name);
  const body = rule.shape.split(HOLE).filter((_piece, i) => i % 3 === 0).map(escape);   // the text between holes
  const re = new RegExp(`^${body.map((text, i) => text + (i < names.length ? (i === names.length - 1 ? '(.+)' : '(.+?)') : '')).join('')}$`);
  const m = re.exec(ref);
  return m ? { ref, ...Object.fromEntries(names.map((name, i) => [name, m[i + 1]!])) } : null;
}

const keptValues = (kept: Json | undefined): Record<string, string> => Object.fromEntries(
  Object.entries(kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {})
    .filter((pair): pair is [string, string | number] => typeof pair[1] === 'string' || typeof pair[1] === 'number')
    .map(([key, value]) => [key, String(value)]));

const homeOf = (manifest: Pick<Manifest, 'home'>) => manifest.home.replace(/\/+$/, '');

/** The address of a ref's own page, from its rule's `link`. Null where the rule has none or a value is missing. */
export function linkOf(manifest: Pick<Manifest, 'home'>, rule: RefRule, ref: string, kept?: Json): string | null {
  const parts = rule.link ? refParts(rule, ref) : null;
  if (!parts) return null;
  const values = Object.fromEntries(Object.entries({ ...keptValues(kept), ...parts }).map(([k, v]) => [k, encodeURIComponent(v)]));
  return fill(rule.link!, { ...values, home: homeOf(manifest) });
}

/** A ref's short id: its rule's `short`, or the ref itself. */
export function shortOf(rule: RefRule, ref: string): string {
  const parts = rule.short ? refParts(rule, ref) : null;
  return (parts && fill(rule.short!, parts)) ?? ref;
}

// An address pattern fits whatever the scheme, a leading `www.`, a slash at the end, the fragment and any
// parameter it doesn't name. A hole fits one path segment or one parameter's value.
interface Shape { host: string; path: string[]; query: [string, string][] }
function shapeOf(address: string): Shape | null {
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`); } catch { return null; }
  return {
    host: url.host.toLowerCase().replace(/^www\./, ''),
    path: url.pathname.split('/').filter(Boolean),
    query: [...url.searchParams.entries()],
  };
}
// The pattern is read as an address too, with each hole swapped for a mark a URL keeps as it is. Where one
// segment holds several holes, each but the last stops at the first text that follows it, as a ref's parts do:
// `{ref}-{slug}` reads `ab12-some-title` as `ab12` and `some-title`.
const MARK = '\u0000';
function piece(text: string, names: string[], value: string, into: Record<string, string>): boolean {
  let n = 0;
  const between = text.split(MARK).map(escape);
  const re = new RegExp(`^${between.map((t, i) => t + (i === between.length - 1 ? '' : i === between.length - 2 ? '(.+)' : '(.+?)')).join('')}$`);
  const m = re.exec(value);
  if (!m) return false;
  for (const got of m.slice(1)) {
    const name = names[n++]!;
    if (into[name] !== undefined && into[name] !== got) return false;
    into[name] = got;
  }
  return true;
}

/** What an address names by one pattern: each hole's value. Null where it doesn't fit. */
export function readPattern(patternText: string, address: string, home: string): Record<string, string> | null {
  const filled = patternText.replace(/\{home\}/g, home);
  const all = holes(filled).map((h) => h.name);
  const marked = shapeOf(filled.replace(HOLE, encodeURIComponent(MARK)));
  const given = shapeOf(address);
  if (!marked || !given || marked.host !== given.host || marked.path.length !== given.path.length) return null;
  const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
  const into: Record<string, string> = {};
  // Holes are numbered in the order they stand in the pattern: path first, then parameters.
  let at = 0;
  const take = (text: string) => { const count = text.split(MARK).length - 1; const names = all.slice(at, at + count); at += count; return names; };
  for (const [i, part] of marked.path.entries()) {
    if (!piece(decode(part), take(decode(part)), decode(given.path[i]!), into)) return null;
  }
  for (const [key, value] of marked.query) {
    const found = given.query.find(([k]) => k === key);
    if (!found || !piece(value, take(value), found[1], into)) return null;
  }
  return into;
}

/**
 * The item an address is the page of, by the manifest's patterns: an item's own page, or a chapter's (which
 * opens its series). Names that aren't parts of the ref come back as `kept`.
 */
export function readAddress(manifest: Pick<Manifest, 'home' | 'refs'>, address: string): Read | null {
  const home = homeOf(manifest);
  const made = (rule: RefRule, values: Record<string, string>) => {
    const ref = rule.shape ? fill(rule.shape, values) : values.ref ?? null;
    const own = new Set(['ref', 'home', ...(rule.shape ? holes(rule.shape).map((h) => h.name) : [])]);
    const kept = Object.fromEntries(Object.entries(values).filter(([name]) => !own.has(name)));
    return ref === null ? null : { ref, ...(Object.keys(kept).length ? { kept } : {}) };
  };
  for (const text of manifest.refs.item.reads ?? []) {
    const values = readPattern(text, address, home);
    const read = values && made(manifest.refs.item, values);
    if (read) return read;
  }
  const chapter = manifest.refs.chapter;
  for (const text of chapter?.reads ?? []) {
    const values = readPattern(text, address, home);
    const read = values && made(chapter!, values);
    const series = read && chapter!.of ? fill(chapter!.of, values) : null;
    if (read && series) return { ref: series, chapter: read.ref, ...(read.kept ? { kept: read.kept } : {}) };
  }
  return null;
}

/**
 * The library's own key for a stored page, and a source's declared one (continuity.pageKey). `kept` is the `extra`
 * its gallery keeps (a chapter's own, for a chapter's pages), which a declared key may name a value of: `{extra.name}`.
 */
export const PAGE_KEY = '{id}://{ref}/{n}.{ext}';
export function pageKey(manifest: Pick<Manifest, 'id' | 'refs' | 'continuity'>, rule: RefRule, ref: string, n: number, ext: string, kept?: Json): string {
  const parts = refParts(rule, ref) ?? { ref };
  // A ref with a shape is written as its parts in order, with a slash between them.
  const written = rule.shape ? holes(rule.shape).map((h) => parts[h.name] ?? '').join('/') : ref;
  const extra = Object.fromEntries(Object.entries(keptValues(kept)).map(([name, value]) => [`extra.${name}`, value]));
  const key = fill(manifest.continuity?.pageKey ?? PAGE_KEY, { ...extra, ...parts, ref: written, id: manifest.id, n: String(n), ext });
  if (key === null) throw new Error(`page key: "${manifest.continuity?.pageKey}" names a part the ref "${ref}" hasn't, or a value its gallery doesn't keep`);
  return key;
}
