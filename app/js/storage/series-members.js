// series-members.js — a series' members as its list says them (the owner's `chapters`, and series.json's), and the versions
// they make up. A version is a language and who released it, named "Language - Group": the same words for its folder and
// for its place in the overview's list.

/** @typedef {{ number?: number | string, kind?: 'volume', locked?: true, language?: string, groups?: string[] }} MemberFields */

/** What the list says of a member beside its id and title: its number and kind, whether it is locked, and its release:
 * the language (a code) and the groups it is by. Every copy of an entry is made with this, so none loses a part.
 * @param {any} entry @returns {MemberFields} */
export const memberFields = (entry) => ({
  ...(entry?.number != null && entry.number !== '' ? { number: entry.number } : {}),
  ...(entry?.kind === 'volume' ? { kind: 'volume' } : {}),
  ...(entry?.locked ? { locked: true } : {}),
  ...(entry?.language ? { language: String(entry.language) } : {}),
  ...(Array.isArray(entry?.groups) && entry.groups.length ? { groups: entry.groups.map(String) } : {}),
});

/** Whether two entries say the same.
 * @param {any} a @param {any} b @returns {boolean} */
export const sameFields = (a, b) => JSON.stringify(memberFields(a)) === JSON.stringify(memberFields(b));

const _names = new Map();
/** A language's name in the language `inLang` ("Spanish (Latin America)"), else its code.
 * @param {string} code @param {string} [inLang] @returns {string} */
export function languageName(code, inLang = 'en') {
  if (!_names.has(inLang)) _names.set(inLang, new Intl.DisplayNames([inLang], { type: 'language', languageDisplay: 'standard' }));
  try { return _names.get(inLang).of(code) || code; } catch { return code; }
}

/** What tells one version from another: its language and groups, whatever the order these are named in.
 * @param {MemberFields | null | undefined} entry @returns {string} */
export const versionKey = (entry) => JSON.stringify([entry?.language ?? '', (entry?.groups ?? []).map((g) => g.trim().toLowerCase()).sort()]);

/** A version's name: "English - Home Hero Scans"; its groups all named ("English - A, B"); the language alone where no group is
 * said, the groups alone where no language is, and '' where neither is.
 * @param {MemberFields | null | undefined} entry @param {string} [inLang] @returns {string} */
export const versionName = (entry, inLang = 'en') => [entry?.language ? languageName(entry.language, inLang) : '', (entry?.groups ?? []).join(', ')].filter(Boolean).join(' - ');
