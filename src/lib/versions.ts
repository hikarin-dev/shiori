// versions.ts — a series' versions as the pages show them (the overview, an item of Browse, a card's Download), by the rules
// of @lib/storage/series-members.js in the app's language: which there are, the one shown, its members, and their names.
import { getLang } from '@lib/i18n.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { languageName, membersOf, rankOf, shownVersion, versionName, versionsOf, type ListedVersion, type MemberFields, type Version } from '@lib/storage/series-members.js';
import type { Translate } from '@/lib/i18n';

export type { ListedVersion, MemberFields, Version };
type Listed = MemberFields & { id: string };

export type VersionView<T> = { versions: Version[]; shown: Version | null; members: T[] };

/** The versions of `members` and those `listed` with none here, the one shown by `choice`, and its members. */
export function versionView<T extends Listed>(members: T[], listed: ListedVersion[] = [], choice: string | null = null): VersionView<T> {
  const order = [getLang()];
  const versions = versionsOf(members, listed, order), shown = shownVersion(versions, choice);
  return { versions, shown, members: shown?.empty ? [] : membersOf(members, shown, order) };
}

type Work = { ref: string; title?: string; language?: string };
/** A single work and its `others`, each a work of its own at its source, as versions to choose from (`key`: its ref): in
 * one order whichever of them is open, named by language, the second of a language "English (2)". */
export function worksView(work: Work & { others?: Work[] }): { versions: Version[]; shown: Version | null } {
  const lang = getLang(), rank = rankOf([lang]), met = new Map<string, number>();
  const versions = [work, ...(work.others ?? [])].sort((a, b) => rank(a.language ?? '') - rank(b.language ?? '') || (a.language ?? '').localeCompare(b.language ?? '')
    || a.ref.localeCompare(b.ref, 'en', { numeric: true })).map((w): Version => {
    const said = w.language ? languageName(w.language, lang) : w.title || '?', n = (met.get(said) ?? 0) + 1;
    met.set(said, n);
    return { key: w.ref, name: n > 1 ? `${said} (${n})` : said, every: false, empty: false, language: w.language ?? '', groups: [], version: '', count: 1 };
  });
  return { versions, shown: versions.find((v) => v.key === work.ref) ?? null };
}

/** What a gallery's own tags say of its version: its one language. (Not its groups: the owner, 2026-12-24.) */
export function releaseOf(tags: { type: string; name: string }[] = []): MemberFields {
  const codes = tags.filter((tg) => tg.type === 'language').map((tg) => (LANG_NAME_TO_CODE as Record<string, string>)[tg.name.toLowerCase()]).filter(Boolean);
  return codes.length === 1 ? { language: codes[0] } : {};
}

/** A version's name in its list: the person's for it, else "English - All groups", "English - Home Hero Scans"; one that says nothing by what its
 * series' tags say (`own`), else "1" (the owner, 2026-12-24). */
export function versionLabel(t: Translate, v: Version, own: MemberFields = {}): string {
  const lang = getLang();
  if (v.name) return v.name;
  if (v.every) return `${languageName(v.language, lang)} - ${t('ver.every')}`;
  return versionName(v, lang) || versionName(own, lang) || '1';
}

/** What stands after a version's name in a list: that nothing of it is here yet. */
export const emptyTag = (t: Translate, v: Version) => (v.empty && !v.version ? t('ver.empty') : undefined);

/** What a gallery joined into version `v` is said to be: in that version. */
export const fieldsOf = (v: Version | null): MemberFields => (!v ? {} : v.version ? { version: v.version }
  : { ...(v.language ? { language: v.language } : {}), ...(v.groups.length ? { groups: v.groups } : {}) });

/** Whose release a member is, where the version shown holds several: its groups, and its language where that is another. */
export const releaseLabel = (m: MemberFields, shown: Version | null): string => (!shown?.every ? ''
  : versionName({ groups: m.groups, ...(m.language && m.language !== shown.language ? { language: m.language } : {}) }, getLang()));
