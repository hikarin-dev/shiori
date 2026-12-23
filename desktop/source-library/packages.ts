// packages.ts — the sources installed here, read by the main process (src/sources/packages.ts reads and checks each):
// from a folder laid out as the release job writes it, and one working folder, a package in no index, for development:
// its `manifest.json` as its author wrote it and its `source.js` as the tools build it, listed as unreleased. Of a
// sign-in (`auth`), the site's own page in Shiori Desktop's window is given (windowSignIn), and pasting the site's
// cookies into one (pastedSignIn); a source with another kind runs signed out, and says so in `without`.
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pastedSignIn, readIndex, readWorking, windowSignIn, type Files, type Host, type Installed, type Reason } from '../../src/sources/packages.ts';
import type { Manifest } from '../../src/sources/types.ts';

export { pastedSignIn, windowSignIn, type Installed, type Reason };

/** What this host gives beyond requests (`needs`): site pages that ask for a source, or earn it a token or a pass. */
export const GIVES: readonly string[] = ['page'];
// Why a source with a sign-in runs signed out here, by the kind of its sign-in. (A key: the main process keeps one and
// hands it to the gate (keys.ts, surface.ts), but nothing here lets a person enter it yet: the source's secret setting
// drawn in its settings, kept by keys.ts, removed by signing out; and the budget told who is signed in, for the
// limits a key raises.)
const SIGNED_OUT: Record<NonNullable<Manifest['auth']>['kind'], string> = {
  window: 'its sign-in names cookies of a site it doesn\'t ask, which signing out would clear: it runs signed out',
  cookies: 'its sign-in names cookies of a site it doesn\'t ask, which signing out would clear: it runs signed out',
  key: 'signing in with a key its site gave isn\'t in Shiori Desktop: it runs signed out',
};
export const DESKTOP: Host = {
  name: 'Shiori Desktop',
  gives: GIVES,
  // A check that wants more than a page that runs (`check: true`) is not one Shiori Desktop's windows pass.
  lacks: { check: 'its site lets it in only once a check in the site\'s own page is passed, and Shiori Desktop\'s windows don\'t pass such checks' },
  signedOut: (m) => (windowSignIn(m) || pastedSignIn(m) ? null : SIGNED_OUT[m.auth!.kind]),
};

/** The files under `dir`. */
export const filesIn = (dir: string): Files => ({ read: (path) => readFile(join(dir, path)).catch(() => null) });

/**
 * The sources in the index at `index` and the working folder at `working`, either left out for none. `gives`: what the
 * working folder's package may need beyond what this host gives, for the development start alone, which runs the cases
 * that don't need it and leaves out those that do.
 */
export async function readInstalled(at: { index?: string | undefined; working?: string | undefined; gives?: string[] }): Promise<Installed[]> {
  const listed = at.index ? await readIndex(filesIn(at.index), DESKTOP) : [];
  if (!at.working) return listed;
  const own = await fromWorking(at.working, at.gives ?? []);
  return [...listed.filter((p) => p.id !== own.id), own];
}

async function fromWorking(dir: string, gives: string[]): Promise<Installed> {
  // (One that can't be read is named by its folder.)
  const named = basename(resolve(dir)), files = filesIn(dir);
  const listed = (fault: Reason): Installed => ({ id: named, version: null, name: named, unreleased: true, unavailable: [fault], without: [] });
  const [manifest, script, page] = await Promise.all(['manifest.json', 'source.js', 'page.js'].map((name) => files.read(name)));
  if (!manifest || !script) return listed({ why: 'files', says: 'the working folder holds no manifest.json and source.js' });
  const found = readWorking({ manifest, script, page: page ?? undefined }, DESKTOP, gives);
  return 'fault' in found ? listed(found.fault) : { ...found, unreleased: true };
}
