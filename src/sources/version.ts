// version.ts — a source's version (host.md, Versions): the major of the spec it is written against, then how many
// times it was released under that major after its first: `1`, `1.1`, `1.2`, … and `2` once every source moves to the
// next major. So a fix, or something new a source reads, is always a `.x`. The first packages said it as a whole number.

const VERSION = /^[1-9]\d{0,3}(?:\.[1-9]\d{0,5})?$/;

/** The version `value` says, or null where it says none. */
export function versionIn(value: unknown): string | null {
  const said = typeof value === 'number' && Number.isInteger(value) ? String(value) : value;
  return typeof said === 'string' && VERSION.test(said) ? said : null;
}
const parts = (version: string) => { const [major, release = '0'] = version.split('.'); return [Number(major), Number(release)] as const; };

/** Whether version `a` comes after version `b`. */
export function isLater(a: string, b: string): boolean {
  const [major, release] = parts(a), [other, before] = parts(b);
  return major !== other ? major > other : release > before;
}

/** The version of the release that follows `last` (undefined: there is none yet), for a package of spec `spec`. */
export function nextVersion(last: string | undefined, spec: string): string {
  const major = Number(spec.split('.')[0]);
  if (last === undefined || parts(last)[0] < major) return String(major);
  return `${parts(last)[0]}.${parts(last)[1] + 1}`;
}
