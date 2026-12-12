// sessions.ts — whether a person is signed in to an installed source here, as the host keeps it (requests.md,
// Accounts): a key entered for it, cookies pasted for it, or the session its sign-in window set. A window's session is
// known by the cookies its window set on the sign-in's domains, noted by name when it closes (never a value), and is
// there while each is still on the sources' session. A source whose site names no account is still signed in so.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from '../../src/sources/types.ts';
import { hasKey, hasPasted } from './keys.ts';

/** A cookie by what names it: its domain as the session keeps it (".example.org" for a whole domain's) and its name. */
export interface Named { domain: string; name: string }

export interface SessionNotes {
  /**
   * What source `id`'s sign-in window set, kept as its session: the cookies on its domains that weren't there before it
   * opened (`before`), or, where it set none new (the person was signed in already), all those there when it closed
   * (`after`). None forgets it.
   */
  keep(id: string, before: Named[], after: Named[]): void;
  /** The cookies source `id`'s window set, as `keep` named them; none where none is noted. */
  names(id: string): Named[];
  forget(id: string): void;
}

/** The notes kept in `dir` (the data folder's `source-sessions`), one file a source. */
export function sessionNotes(dir: string): SessionNotes {
  const file = (id: string) => join(dir, `${id}.json`);
  const key = (c: Named) => `${c.domain}\n${c.name}`;
  return {
    keep(id, before, after) {
      const fresh = after.filter((c) => !before.some((b) => key(b) === key(c)));
      const kept = fresh.length ? fresh : after;
      if (!kept.length) { rmSync(file(id), { force: true }); return; }
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(id), `${JSON.stringify({ cookies: kept.map(({ domain, name }) => ({ domain, name })) }, null, 2)}\n`);
    },
    names: (id) => (existsSync(file(id)) ? (JSON.parse(readFileSync(file(id), 'utf8')) as { cookies: Named[] }).cookies : []),
    forget: (id) => rmSync(file(id), { force: true }),
  };
}

/**
 * Whether source `id` has a sign-in kept here, by its manifest's kind: a key entered (in `keys`), cookies pasted (in
 * `pasted`), or, for a window, every cookie its window set still on `session` and unexpired.
 */
export async function storedSignIn(o: {
  id: string; manifest: Manifest; keys: string; pasted: string; notes: SessionNotes;
  session: { cookies: { get(filter: object): Promise<{ domain?: string; name: string; expirationDate?: number }[]> } };
}): Promise<boolean> {
  const auth = o.manifest.auth;
  if (auth?.kind === 'key') return !!auth.key && hasKey(o.keys, o.id, auth.key.setting);
  if (auth?.kind === 'cookies') return hasPasted(o.pasted, o.id);
  if (auth?.kind !== 'window') return false;
  const wanted = o.notes.names(o.id);
  if (!wanted.length) return false;
  const now = Date.now() / 1000;
  const live = (await o.session.cookies.get({})).filter((c) => c.expirationDate === undefined || c.expirationDate > now);
  return wanted.every((n) => live.some((c) => (c.domain ?? '') === n.domain && c.name === n.name));
}
