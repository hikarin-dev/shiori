// repositories.ts — the repositories a person added and the sources installed from them (src/sources/repositories.ts),
// kept in a folder of the app's data.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sourceRepositories as repositories, type Store } from '../../src/sources/repositories.ts';
import * as addresses from './addresses.ts';
import { DESKTOP } from './packages.ts';

export { type Answer, type Offer, type State } from '../../src/sources/repositories.ts';

function storeIn(dir: string): Store {
  const at = (path: string) => join(dir, path);
  return {
    read: (path) => readFile(at(path)).catch(() => null),
    // (Written whole, then put in its place.)
    async write(path, bytes) {
      await mkdir(dirname(at(path)), { recursive: true });
      await writeFile(at(`${path}.new`), bytes);
      await rename(at(`${path}.new`), at(path));
    },
    remove: (path) => rm(at(path), { recursive: true, force: true }),
    async move(from, to) {
      await mkdir(dirname(at(to)), { recursive: true });
      await rm(at(to), { recursive: true, force: true });
      await rename(at(from), at(to));
    },
  };
}

export const sourceRepositories = ({ dir, ...o }: { dir: string } & Omit<Parameters<typeof repositories>[0], 'store' | 'host' | 'addresses'>) =>
  repositories({ ...o, store: storeIn(dir), host: DESKTOP, addresses });
