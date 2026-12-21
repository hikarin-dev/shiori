// signs.ts — what an answer means (traffic.md, Errors). First by what the manifest declares of this site
// (`signs`, in order), then by the library's own reading of the status (L7.2).
import { namedTime } from './clock.ts';
import { fitsAny } from './hosts.ts';
import { readPattern } from './templates.ts';
import type { Code, Sign } from './types.ts';

export interface Seen {
  url: URL;
  status: number;
  headers: Record<string, string>;
  /** Where the answer redirects to, already made absolute. */
  location?: string;
  /** The answer's text, where it was read as text. */
  text?: string;
  /** The answer's length in bytes, where its body was read. */
  length?: number;
}
export interface Meaning {
  /** 'ok': an answer to hand on. 'redirect': to follow, where it leads to a declared host. */
  is: Code | 'ok' | 'redirect';
  /** For 'throttled': when the site may be asked again, where the answer names a time. */
  until?: number | null;
  /** For 'check': the site's page a person passes it on, as the sign names it (`{url}`: the address the answer is of). */
  page?: string;
}

const statuses = (status: Sign['status']) => (status === undefined ? null : Array.isArray(status) ? status : [status]);

// `words`: the answer's text in lower case, as a sign's `text` is matched (signed).
function holds(sign: Sign, seen: Seen, home: string, words: string | undefined): boolean {
  if (sign.on && !fitsAny(sign.on, seen.url)) return false;
  if (statuses(sign.status)?.includes(seen.status) === false) return false;
  if (sign.header !== undefined) {
    const value = seen.headers[sign.header];
    if (value === undefined || (sign.value !== undefined && !value.includes(sign.value))) return false;
  }
  if (sign.text !== undefined && !words?.includes(sign.text.toLowerCase())) return false;
  if (sign.empty && seen.length !== 0) return false;
  if (sign.redirect !== undefined && !(seen.location && readPattern(sign.redirect, seen.location, home))) return false;
  return true;
}

/** Whether any sign reads the answer's text: the gate then reads the body before it decides. */
export const readsText = (signs: Sign[] | undefined): boolean => !!signs?.some((sign) => sign.text !== undefined || sign.empty);

/**
 * What the declared signs alone say of an answer: the first that holds, or null. A sign's `text` is found in the
 * answer's text whatever the case of either: a site writes the words it shows people as it styles them ("Captcha",
 * "CAPTCHA", "captcha"), and changes that without changing what they mean.
 */
export function signed(signs: Sign[] | undefined, seen: Seen, o: { home: string; now: number }): (Meaning & { is: Sign['is'] }) | null {
  const home = o.home.replace(/\/+$/, '');
  const words = signs?.some((sign) => sign.text !== undefined) ? seen.text?.toLowerCase() : undefined;
  for (const sign of signs ?? []) {
    if (!holds(sign, seen, home, words)) continue;
    if (sign.is === 'check' && sign.page) return { is: 'check', page: sign.page === '{url}' ? seen.url.href : sign.page };
    if (sign.is !== 'throttled') return { is: sign.is };
    const until = typeof sign.wait === 'number' ? o.now + sign.wait * 1000
      : namedTime(seen.headers[sign.wait ? sign.wait.header : 'retry-after'], o.now);
    return { is: 'throttled', until };
  }
  return null;
}

export function meaning(signs: Sign[] | undefined, seen: Seen, o: { home: string; now: number; see?: number[] }): Meaning {
  const by = signed(signs, seen, o);
  if (by) return by;
  const retryAfter = () => namedTime(seen.headers['retry-after'], o.now);
  const { status } = seen;
  if (o.see?.includes(status)) return { is: 'ok' };
  if (status >= 200 && status < 300) return { is: 'ok' };
  if (seen.location && [301, 302, 303, 307, 308].includes(status)) return { is: 'redirect' };
  if (status === 429 || (status === 503 && retryAfter() !== null)) return { is: 'throttled', until: retryAfter() };
  if (status === 404 || status === 410) return { is: 'not-found' };
  if (status === 401) return { is: 'sign-in' };
  return { is: 'unavailable' };
}
