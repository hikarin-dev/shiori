// sessions.ts — whether a person is signed in to an installed source here, as the host keeps it (requests.md,
// Accounts): a key entered for it, cookies pasted for it, or the session its sign-in window set. A window's session is
// known by the cookies that carry it, noted by name when the window closes (never a value), and is there while each is
// still on the sources' session. A source whose site names no account is still signed in so.
//
// Which cookies carry it: those on the sign-in's domains the window set or changed (a site may give every visitor its
// session cookie and only change its value as they sign in). Where the manifest names them (`auth.holds`), those
// alone, changed or not where the window ended past its sign-in page (a site may tie the sign-in to the cookie on its
// own side and leave it as it was); else those meant to outlast the visit, since a cookie gone within a day of the
// window closing (an advert's counter, a visit's) can't be what keeps a sign-in. Values are compared by a digest held
// only while the window is open, never written.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from '../../src/sources/types.ts';
import { hasKey, hasPasted } from './keys.ts';

/** A cookie by what names it: its domain as the session keeps it (".example.org" for a whole domain's) and its name. */
export interface Named { domain: string; name: string }
/** A cookie as the sign-in window saw it: by name, a digest of its value, and when it expires (seconds; none: never). */
export interface Seen extends Named { digest: string; expires?: number }

/** A cookie that will be gone within this long (seconds) of the window closing carries no kept sign-in, unless named. */
export const LASTING = 24 * 60 * 60;

/** `cookies` (as the session lists them) as the window sees them: the value read only to be digested, here. */
export const seen = (cookies: { domain?: string; name: string; value?: string; expirationDate?: number }[]): Seen[] => cookies.map((c) => ({
  domain: c.domain ?? '', name: c.name, digest: createHash('sha256').update(c.value ?? '').digest('base64'),
  ...(c.expirationDate !== undefined ? { expires: c.expirationDate } : {}),
}));

export interface SessionNotes {
  /**
   * What source `id`'s sign-in window set, kept as its session: of the cookies on its domains when it closed (`after`),
   * those new or changed since it opened (`before`), and of those, the ones its manifest names (`holds`), or, where it
   * names none, those that outlast `now` (seconds) by a day. Where the window ended `past` its sign-in page, the ones
   * its manifest names are kept whether or not they changed. Where none is, the note stands as it was (the window was
   * opened and closed with no sign-in); where nothing at all is on its domains, it's forgotten.
   */
  keep(id: string, before: Seen[], after: Seen[], o?: { holds?: string[]; past?: boolean; now?: number }): void;
  /** The cookies source `id`'s window set, as `keep` named them; none where none is noted. */
  names(id: string): Named[];
  forget(id: string): void;
}

/** The notes kept in `dir` (the data folder's `source-sessions`), one file a source. */
export function sessionNotes(dir: string): SessionNotes {
  const file = (id: string) => join(dir, `${id}.json`);
  const key = (c: Named) => `${c.domain}\n${c.name}`;
  return {
    keep(id, before, after, { holds, past = false, now = Date.now() / 1000 } = {}) {
      if (!after.length) { rmSync(file(id), { force: true }); return; }
      const was = new Map(before.map((c) => [key(c), c.digest]));
      const changed = after.filter((c) => was.get(key(c)) !== c.digest);
      const kept = holds?.length ? (past ? after : changed).filter((c) => holds.includes(c.name))
        : changed.filter((c) => c.expires === undefined || c.expires >= now + LASTING);
      if (!kept.length) return;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(id), `${JSON.stringify({ cookies: kept.map(({ domain, name }) => ({ domain, name })) }, null, 2)}\n`);
    },
    names: (id) => (existsSync(file(id)) ? (JSON.parse(readFileSync(file(id), 'utf8')) as { cookies: Named[] }).cookies : []),
    forget: (id) => rmSync(file(id), { force: true }),
  };
}

/**
 * Whether source `id` has a sign-in kept here, by its manifest's kind: a key entered (in `keys`), cookies pasted (in
 * `pasted`), or, for a window, every cookie noted as carrying its session still on `session` and unexpired.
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
