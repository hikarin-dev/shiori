// check-package.ts — stops a build whose program is missing something it needs (electron-builder's `afterPack`, run for
// pack, dist and dev-update, before the installer is made). v1.4.15 was published without most of its packages, and the
// copies installed from it could not update. It compares the packed program with this folder:
//   - every package the app depends on, and each one those depend on (an optional one where it is installed here), with
//     its native parts;
//   - every file `files` and `extraResources` name (package.json).
import { listPackage } from '@electron/asar';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Filter = string[];
type Manifest = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; build: { files: Filter; extraResources: { from: string; to: string; filter?: Filter }[] } };

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string): Manifest => JSON.parse(fs.readFileSync(file, 'utf8'));
const taken = (file: string, filter: Filter) => filter.some((f) => !f.startsWith('!') && path.matchesGlob(file, f))
  && !filter.some((f) => f.startsWith('!') && path.matchesGlob(file, f.slice(1)));
const filesIn = (dir: string) => (fs.readdirSync(dir, { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));

/** What the program in `resources` lacks of what `desktop` says it carries. */
export function missingFrom(resources: string, desktop = here): string[] {
  const asar = path.join(resources, 'app.asar');
  const packed = new Set(listPackage(asar, { isPack: false }).map((f) => f.replaceAll('\\', '/').slice(1)));
  const { build, dependencies = {} } = read(path.join(desktop, 'package.json'));
  const missing: string[] = [];

  for (const file of filesIn(desktop).filter((f) => !/^(node_modules|dist|dist-dev|ui|tests)\//.test(f) && taken(f, build.files))) if (!packed.has(file)) missing.push(file);
  for (const { from, to, filter = ['**'] } of build.extraResources) {
    const files = filesIn(path.join(desktop, from)).filter((f) => taken(f, filter));
    if (!files.length) missing.push(`${to}/ (nothing in ${from})`);
    for (const f of files) if (!fs.existsSync(path.join(resources, to, f))) missing.push(`${to}/${f}`);
  }

  // A package is looked for as Node does: beside the one that asks for it, then in each folder above.
  const seen = new Set<string>();
  const visit = (names: string[], from: string) => {
    for (const name of names) {
      let dir = from, at = '';
      for (;;) {
        at = `${dir && `${dir}/`}node_modules/${name}`;
        if (packed.has(`${at}/package.json`) || !dir) break;
        dir = dir.includes('/node_modules/') ? dir.slice(0, dir.lastIndexOf('/node_modules/')) : '';
      }
      if (!packed.has(`${at}/package.json`)) { missing.push(`${name}, which ${from || 'the app'} needs`); continue; }
      if (seen.has(at)) continue;
      seen.add(at);
      const source = path.join(desktop, at);
      for (const f of filesIn(source)) if (f.endsWith('.node') && !packed.has(`${at}/${f}`)) missing.push(`${at}/${f}`);
      const its = read(path.join(source, 'package.json'));
      const optional = Object.keys(its.optionalDependencies ?? {});
      const installed = (n: string) => [path.join(source, 'node_modules', n), path.join(desktop, 'node_modules', n)].some((d) => fs.existsSync(d));
      visit([...Object.keys(its.dependencies ?? {}).filter((n) => !optional.includes(n)), ...optional.filter(installed)], at);
    }
  };
  visit(Object.keys(dependencies), '');
  return missing;
}

export default async function afterPack({ appOutDir }: { appOutDir: string }) {
  const missing = missingFrom(path.join(appOutDir, 'resources'));
  if (missing.length) throw new Error(`The packed program is missing:\n  ${missing.join('\n  ')}`);
  console.log('  • the packed program has everything it needs');
}
