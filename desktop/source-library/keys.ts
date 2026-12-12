// keys.ts — the keys a person enters for installed sources (a `secret` setting: an API key a site gave them), kept by
// the main process alone (host.md, H2): encrypted by the system's own store (Electron's safeStorage), one file a
// source's setting, in a folder of the host's data (KEYS). Never kept in plain text: where the system can't encrypt,
// nothing is kept. The runner page is handed a key only for the gate to attach (surface.ts 'sources:secret'); nothing
// else reads one, and nothing here logs or returns one but `get`.
//
// Whether a key is kept, and removing a source's keys, need no decrypting, so the tools ask them with no Electron.
import { existsSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ID } from '../../src/sources/manifest.ts';

/** What encrypts: Electron's safeStorage, or a test's stand-in. */
export interface Crypt {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

/** The folder, in a host's data folder, its sources' keys are kept in. */
export const KEYS = 'source-keys';
// A setting's id, as the manifest's schema has it.
const SETTING = /^[a-z][a-z0-9_-]{0,39}$/;

/** The file source `id`'s key for `setting` is kept in, under `dir`. Throws for an id or a setting no manifest has. */
export function keyFile(dir: string, id: string, setting: string): string {
  if (!ID.test(id) || !SETTING.test(setting)) throw new Error('no such source or setting');
  return join(dir, id, `${setting}.key`);
}

/** Whether a key is kept for source `id`'s `setting`. */
export const hasKey = (dir: string, id: string, setting: string): boolean => existsSync(keyFile(dir, id, setting));

/** Removes every key kept for source `id`. Whether there was one. */
export function forgetKeys(dir: string, id: string): boolean {
  const folder = join(dir, id);
  if (!ID.test(id) || !existsSync(folder)) return false;
  rmSync(folder, { recursive: true, force: true });
  return true;
}

/** The keys kept under `dir`, encrypted by `crypt`. */
export function sourceKeys(dir: string, crypt: Crypt) {
  return {
    /** Source `id`'s key for `setting`, or undefined where none is kept or it can't be read here. */
    async get(id: string, setting: string): Promise<string | undefined> {
      let data: Buffer;
      try { data = await readFile(keyFile(dir, id, setting)); } catch { return undefined; }
      try { return crypt.decryptString(data) || undefined; } catch { return undefined; }
    },
    /** Keeps `key` for source `id`'s `setting`, in place of any before. */
    async set(id: string, setting: string, key: string): Promise<void> {
      const file = keyFile(dir, id, setting);
      if (!key) throw new Error('there is no key to keep');
      if (!crypt.isEncryptionAvailable()) throw new Error('this system can\'t encrypt the key, so it isn\'t kept');
      await mkdir(join(dir, id), { recursive: true });
      // Whole or not at all: written beside it, then put in its place.
      await writeFile(`${file}.new`, crypt.encryptString(key));
      await rename(`${file}.new`, file);
    },
  };
}
export type SourceKeys = ReturnType<typeof sourceKeys>;
