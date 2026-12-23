// source-package.ts — installed sources made by a test: a manifest that fits, a tiny source written against what a
// source's frame offers (one plain script that leaves its `open` at `source`), a page script for its site's pages,
// and a folder laid out as the release
// job writes one (index.json, then packages/<id>/<version>/ with each file's SHA-256 in the index). Every name in
// them is one set aside for examples.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Index, IndexEntry, Manifest } from '../../../src/sources/types.ts';

export const manifest = (more: Partial<Manifest> = {}): Manifest => ({
  spec: '1.0', id: 'example', name: 'Example', home: 'https://example.org', kind: 'series', adult: false, languages: ['en'],
  hosts: [
    'example.org',
    { host: 'api.example.org', as: 'client' },
    { host: 'www.example.org', session: true, referer: 'https://www.example.org/', origin: 'https://www.example.org' },
    '*.cdn.example.net',
    'private.example.org',
  ],
  pace: { basis: { from: 'default' } },
  lists: ['popular'],
  refs: { item: { link: '{home}/title/{ref}', reads: ['{home}/title/{ref}'] } },
  gives: ['cover'],
  ...more,
});

/** The source: each call asks the stand-in site once, through the one handle it has for it. */
export const SCRIPT = `globalThis.source = (h) => ({
  async list(kind) {
    const answer = await h.fetch('https://api.example.org/list/' + kind, { as: 'json' });
    return { items: answer.json.items, next: null };
  },
  async item(ref) {
    const answer = await h.fetch('https://api.example.org/item/' + encodeURIComponent(ref), { as: 'json' });
    return { ref, title: answer.json.title, cover: 'https://img.cdn.example.net/' + ref + '.png' };
  },
  async pages(ref) { return [{ picture: 'https://img.cdn.example.net/' + ref + '/1.png' }]; },
  derive(kept) { return { ref: String(kept.ref), title: String(kept.title) }; },
});
`;
/** A source whose \`item\` never answers, nor lets anything else in its frame run. */
export const HANGS = SCRIPT.replace(/async item\(ref\) \{/, 'async item(ref) { for (;;) {}');

/**
 * A page script as the tools pack one (its module's exports left at `__page`), its functions asking the site's own
 * client: `read` serves `pages` and says whether it was put in before the page's own scripts ran, and for `wait` waits
 * for what the site's page keeps a moment after it loads, and for what never comes; `gate` serves `token`.
 */
export const PAGE = `var __page = (() => {
  const before = typeof window.siteClient === 'undefined';
  async function read(route, value, page) {
    if (route === 'pages' && value === 'wait') {
      const start = Date.now();
      const later = await page.wait(() => sessionStorage.getItem('later'));
      const tookLater = Date.now() - start;
      const never = await page.wait(() => sessionStorage.getItem('never'), 300);
      return { later, tookLater, never: never === undefined, tookNever: Date.now() - start - tookLater };
    }
    if (route === 'pages') return { pages: await window.siteClient.pages(value), before };
    throw new Error('no route ' + route);
  }
  async function gate(route) {
    if (route === 'token') return window.siteClient.token();
    throw new Error('no route ' + route);
  }
  return { read, gate };
})();
`;

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

export interface Made { manifest: Manifest; script?: string; page?: string; capture?: string; version?: number | string; entry?: Partial<IndexEntry> }

/** Writes an index of these packages into `dir`, as the release job would. */
export function writeIndex(dir: string, made: Made[]): void {
  const packages = made.map(({ manifest: m, script = SCRIPT, page, capture, version = 1, entry = {} }): IndexEntry => {
    const path = `packages/${m.id}/${version}/`;
    const files: Record<string, string> = {
      'manifest.json': JSON.stringify({ ...m, version, calls: ['list', 'item', 'pages', 'derive', ...(/\breads\(/.test(script) ? ['reads'] : [])], needs: entry.needs ?? [], sourceHash: sha(script) }, null, 2),
      'source.js': script,
      ...(page !== undefined ? { 'page.js': page } : {}),
      ...(capture !== undefined ? { 'capture.js': capture } : {}),
      'report.json': '{}\n',
    };
    mkdirSync(join(dir, path), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, path, name), text);
    return {
      id: m.id, version: String(version), spec: m.spec, name: m.name, ...(m.icon ? { icon: m.icon } : {}), kind: m.kind, adult: m.adult, languages: m.languages,
      hosts: m.hosts.map((h) => (typeof h === 'string' ? h : h.host)), needs: [], path,
      files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])), ...entry,
    };
  });
  const index: Index = { format: 1, spec: '1', made: '2026-12-10T00:00:00.000Z', packages };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 2));
}

/** Writes a working folder into `dir`: the manifest as its author wrote it, the source as one script, and its page script. */
export function writeWorking(dir: string, m: Manifest, script = SCRIPT, page?: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  writeFileSync(join(dir, 'source.js'), script);
  if (page !== undefined) writeFileSync(join(dir, 'page.js'), page);
}
