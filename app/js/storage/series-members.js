// series-members.js — a series' members as its list says them (the owner's `chapters`, and series.json's), and the versions
// they make up. A version is a language and who released it, named "Language - Group", or one the person made, by the name
// they gave it: the same words for its folder and for its place in the overview's list. Pure.
//
// The owner's `chapters` holds every chapter of every version, and its `versions` lists those known with no chapter here
// yet: a language the source has the series in ({ language }), one made by hand ({ version }); and, for any version the person
// renamed, their `name` for it: a label on the version, so chapters its source adds later are in it too.

/** @typedef {{ number?: number | string, kind?: 'volume', locked?: true, language?: string, groups?: string[], version?: string, posted?: number }} MemberFields */
/** @typedef {MemberFields & { id: string, title?: string }} Member */
/** @typedef {MemberFields & { name?: string }} ListedVersion */

/** What the list says of a member beside its id and title: its number and kind, whether it is locked, its release (the
 * language, a code, the groups it is by, when it was posted, in seconds) and the version the person put it in. Every copy of an entry is made with this, so none loses a part.
 * @param {any} entry @returns {MemberFields} */
export const memberFields = (entry) => ({
  ...(entry?.number != null && entry.number !== '' ? { number: entry.number } : {}),
  ...(entry?.kind === 'volume' ? { kind: 'volume' } : {}),
  ...(entry?.locked ? { locked: true } : {}),
  ...(entry?.language ? { language: String(entry.language) } : {}),
  ...(Array.isArray(entry?.groups) && entry.groups.length ? { groups: entry.groups.map(String) } : {}),
  ...(entry?.version ? { version: String(entry.version) } : {}),
  ...(Number(entry?.posted) > 0 ? { posted: Number(entry.posted) } : {}),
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

/** A name Windows (and every other system) accepts for a file or folder, `max` characters at most; '' where nothing is left.
 * @param {unknown} value @param {number} [max] @returns {string} */
export function safeName(value, max = 100) {
  let name = String(value || '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim();
  name = name.slice(0, max).trim().replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `_${name}` : name;
}

/** What tells one version from another: the person's own name for it, else its language and groups, whatever the order
 * these are named in.
 * @param {MemberFields | null | undefined} entry @returns {string} */
export const versionKey = (entry) => (entry?.version ? `own:${entry.version}`
  : JSON.stringify([entry?.language ?? '', (entry?.groups ?? []).map((g) => g.trim().toLowerCase()).sort()]));

/** The versions a list of `listed` ones is with `more` added, each once, as it came first.
 * @param {ListedVersion[] | null | undefined} listed @param {ListedVersion[]} more @returns {ListedVersion[]} */
export function withVersions(listed, more) {
  /** @type {Map<string, ListedVersion>} */
  const out = new Map();
  for (const v of [...(listed ?? []), ...more]) {
    const { number: _, kind: __, locked: ___, posted: ____, ...said } = memberFields(v), key = versionKey(said), name = out.get(key)?.name ?? v.name;
    if (name || Object.keys(said).length) out.set(key, { ...said, ...(name ? { name: String(name) } : {}) });
  }
  return [...out.values()];
}

/** The versions `listed` with the one `entry` is of named `name` ('': by what it is again).
 * @param {ListedVersion[] | null | undefined} listed @param {MemberFields} entry @param {string} name @returns {ListedVersion[]} */
export function renamedVersion(listed, entry, name) {
  const key = versionKey(entry), has = (listed ?? []).some((v) => versionKey(v) === key);
  return withVersions([], [...(listed ?? []), ...(has ? [] : [entry])].map((v) => (versionKey(v) === key ? { ...v, name } : v)));
}

/** A version's name: the person's own for it, else "English - Home Hero Scans", its groups all named ("English - A, B"); the
 * language alone where no group is said, the groups alone where no language is, '' where neither is.
 * @param {MemberFields | null | undefined} entry @param {string} [inLang] @returns {string} */
export const versionName = (entry, inLang = 'en') => entry?.version
  || [entry?.language ? languageName(entry.language, inLang) : '', (entry?.groups ?? []).join(', ')].filter(Boolean).join(' - ');

/** `every`: a language's releases together, each number once. `empty`: known, with no chapter here. `name`: the person's for it.
 * @typedef {{ key: string, name: string, every: boolean, empty: boolean, language: string, groups: string[], version: string, count: number }} Version */

const EVERY = 'every:';
const _number = (/** @type {MemberFields} */ m) => (m.number == null || m.number === '' || !Number.isFinite(Number(m.number)) ? null : Number(m.number));
const _slot = (/** @type {MemberFields} */ m) => (_number(m) === null ? null : `${m.kind ?? ''}:${_number(m)}`);

// Languages as they are preferred: `order` (the person's first), then English, Japanese, then as they come. A region's own
// (es-419) stands for its language where that isn't there itself.
/** @param {string[]} order @returns {(language: string) => number} */
export function rankOf(order) {
  const all = [...order, 'en', 'ja'].map(_plain), base = (/** @type {string} */ l) => l.split('-')[0];
  return (language) => {
    const of = _plain(language), near = all.findIndex((l) => base(l) === base(of));
    return near < 0 ? 2 * all.length : 2 * near + Number(!all.includes(of));
  };
}
const _SCRIPTS = /** @type {Record<string, string>} */ ({ 'zh-cn': 'zh-hans', 'zh-tw': 'zh-hant' });
const _plain = (/** @type {string} */ l) => _SCRIPTS[l.toLowerCase()] ?? l.toLowerCase();

/** The one of `languages` read first: by `order`, English, Japanese, then as they come.
 * @param {string[]} languages @param {string[]} [order] @returns {string | undefined} */
export function firstLanguage(languages, order = []) {
  const rank = rankOf(order);
  return languages.length ? languages.reduce((best, l) => (rank(l) < rank(best) ? l : best)) : undefined;
}

// Each member with its language: a member that says neither a language nor a version is in the series' first.
/** @param {Member[]} members @param {string[]} order @returns {Member[]} */
function _spoken(members, order) {
  const rank = rankOf(order), said = members.filter((m) => m.language && !m.version).map((m) => /** @type {string} */ (m.language));
  const first = said.reduce((best, l) => (best && rank(best) <= rank(l) ? best : l), '');
  return first ? members.map((m) => (m.language || m.version ? m : { ...m, language: first })) : members;
}

/** A series' versions, as its list shows them: by language (as preferred: `order`, English, Japanese, then as they come), a
 * language of several releases with all of them first, and those with no chapter here after the ones that have some.
 * @param {Member[]} members @param {ListedVersion[]} [listed] the owner's `versions` @param {string[]} [order] @returns {Version[]} */
export function versionsOf(members, listed = [], order = []) {
  const rank = rankOf(order), names = new Map(listed.map((v) => [versionKey(v), v.name]));
  /** @type {Map<string, Version>} */
  const found = new Map();
  /** @param {MemberFields} m @param {boolean} empty */
  const add = (m, empty) => {
    const key = versionKey(m), was = found.get(key);
    if (was) { if (!empty) was.count++; return; }
    found.set(key, { key, name: names.get(key) ?? '', every: false, empty, language: m.version ? '' : m.language ?? '', groups: m.version ? [] : m.groups ?? [], version: m.version ?? '', count: empty ? 0 : 1 });
  };
  for (const m of _spoken(members, order)) add(m, false);
  const loaded = [...found.values()], has = new Set(loaded.map((v) => v.language));
  for (const v of listed) if (v.version || (v.language && !has.has(v.language))) add(v, true);
  const out = [...found.values()];
  for (const language of has) {
    const of = loaded.filter((v) => !v.version && v.language === language);
    if (language && of.length > 1) out.push({ key: EVERY + language, name: '', every: true, empty: false, language, groups: [], version: '', count: of.reduce((n, v) => n + v.count, 0) });
  }
  // (Each part keeps the order it was met in: sorting is stable.)
  return out.sort((a, b) => Number(a.empty) - Number(b.empty) || Number(!!a.version) - Number(!!b.version)
    || rank(a.language) - rank(b.language) || (a.language === b.language ? Number(b.every) - Number(a.every) : 0));
}

/** The version shown: the one chosen (`choice`, a key) while it is one of them, else the first with chapters.
 * @param {Version[]} versions @param {string | null} [choice] @returns {Version | null} */
export const shownVersion = (versions, choice) => versions.find((v) => v.key === choice) ?? versions[0] ?? null;

/** A series' members as version `shown` has them, in the series' order. All of a language's: each number once, from the
 * release with the most of them (an open one before a locked one, else the one posted last), and a number that language
 * lacks from the next that has it. A member with no number is always its language's own.
 * @template {Member} T @param {T[]} members @param {Version | null} shown @param {string[]} [order] @returns {T[]} */
export function membersOf(members, shown, order = []) {
  if (!shown) return members;
  const spoken = _spoken(members, order);
  if (!shown.every) return members.filter((_, i) => versionKey(spoken[i]) === shown.key);
  const rank = rankOf(order);
  /** @type {Map<string, number>} */
  const sizes = new Map();
  for (const m of spoken) sizes.set(versionKey(m), (sizes.get(versionKey(m)) ?? 0) + 1);
  const theirs = (/** @type {Member} */ m) => !m.version && m.language === shown.language;
  // Whether `a` comes before `b`, both of one number.
  const before = (/** @type {Member} */ a, /** @type {Member} */ b) => Number(theirs(b)) - Number(theirs(a)) || Number(!!a.locked) - Number(!!b.locked)
    || rank(a.language ?? '') - rank(b.language ?? '') || (sizes.get(versionKey(b)) ?? 0) - (sizes.get(versionKey(a)) ?? 0) || (b.posted ?? 0) - (a.posted ?? 0);
  /** @type {Map<string, number>} */
  const best = new Map();
  spoken.forEach((m, i) => {
    const slot = m.version ? null : _slot(m);
    if (slot === null) return;
    const was = best.get(slot);
    if (was === undefined || before(m, spoken[was]) < 0) best.set(slot, i);
  });
  const picked = new Set(best.values());
  const out = members.filter((_, i) => theirs(spoken[i]) && (_slot(spoken[i]) === null || picked.has(i)));
  // Another language's, each after the last of its kind with a lower number.
  members.forEach((m, i) => {
    if (theirs(spoken[i]) || !picked.has(i)) return;
    const n = /** @type {number} */ (_number(m));
    const at = out.findLastIndex((o) => o.kind === m.kind && _number(o) !== null && /** @type {number} */ (_number(o)) < n);
    const same = out.findIndex((o) => o.kind === m.kind);
    out.splice(at >= 0 ? at + 1 : same >= 0 ? same : out.length, 0, m);
  });
  return out;
}

/** The folder each version's chapters are kept in, within their series' folder: version key → name. None while the series
 * has one version (its chapters are in the series' folder itself); from its second on, one each, a name once given kept,
 * whatever the version is called later (a folder is never renamed by a changed name). The owner keeps it as its
 * `versionFolders`: having it is what tells a series whose folder holds versions from one whose folder holds chapters.
 * `own`: what the series' tags say of a version that says nothing of itself.
 * @param {Member[]} members @param {ListedVersion[] | null | undefined} listed @param {Record<string, string> | null | undefined} had @param {MemberFields} [own]
 * @returns {Record<string, string> | null} */
export function versionFolders(members, listed, had, own = {}) {
  const versions = versionsOf(members, listed ?? []).filter((v) => !v.every && !v.empty);
  if (!had && versions.length < 2) return null;
  const out = { ...had }, taken = new Set(Object.values(out).map((n) => n.toLowerCase()));
  for (const v of versions) {
    if (out[v.key]) continue;
    const base = safeName(v.name || versionName(v) || versionName(own), 60) || '1';
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})`;
    taken.add(name.toLowerCase());
    out[v.key] = name;
  }
  return out;
}

/** Where each member of series `owner` goes in its series' folder: its version's folder ('' for none), its place among
 * the chapters it is with and in the whole list, and its entry there.
 * @param {{ chapters?: Member[] | null, versionFolders?: Record<string, string> | null } | null | undefined} owner
 * @returns {Map<string, { folder: string, index: number, at: number, entry: Member }>} */
export function memberPlaces(owner) {
  const all = owner?.chapters ?? [], folders = owner?.versionFolders, spoken = folders ? _spoken(all, []) : all;
  /** @type {Map<string, number>} */
  const count = new Map();
  return new Map(all.map((entry, i) => {
    // (One that says no language is in its own version's folder, once that has one, whatever languages join the series.)
    const folder = folders ? folders[versionKey(entry)] ?? folders[versionKey(spoken[i])] ?? '' : '', index = count.get(folder) ?? 0;
    count.set(folder, index + 1);
    return [String(entry.id), { folder, index, at: i, entry }];
  }));
}

/** How many chapters and volumes a series has: each number once, whatever its versions, and those with no number as many as
 * the version with the most of them has. Locked ones aren't counted.
 * @param {MemberFields[]} members @returns {number} */
export function countOf(members) {
  const numbers = new Set();
  /** @type {Map<string, number>} */
  const without = new Map();
  for (const m of members) {
    if (m.locked) continue;
    const slot = _slot(m);
    if (slot === null) without.set(versionKey(m), (without.get(versionKey(m)) ?? 0) + 1); else numbers.add(slot);
  }
  return numbers.size + Math.max(0, ...without.values());
}
