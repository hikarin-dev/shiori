// versions.ts — a series' versions as the pages show them (the overview, an item of Browse, a card's Download), by the rules
// of @lib/storage/series-members.js in the app's language: which there are, the one shown, its members, and their names.
import { getLang } from '@lib/i18n.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { languageName, membersOf, shownVersion, versionName, versionsOf, type MemberFields, type Version } from '@lib/storage/series-members.js';
import type { Translate } from '@/lib/i18n';

export type { MemberFields, Version };
type Listed = MemberFields & { id: string };

export type VersionView<T> = { versions: Version[]; shown: Version | null; members: T[] };

/** The versions of `members` and those `listed` with none here, the one shown by `choice`, and its members. */
export function versionView<T extends Listed>(members: T[], listed: MemberFields[] = [], choice: string | null = null): VersionView<T> {
  const order = [getLang()];
  const versions = versionsOf(members, listed, order), shown = shownVersion(versions, choice);
  return { versions, shown, members: shown?.empty ? [] : membersOf(members, shown, order) };
}

/** What a gallery's own tags say of its version: its one language, its groups. */
export function releaseOf(tags: { type: string; name: string }[] = []): MemberFields {
  const codes = tags.filter((tg) => tg.type === 'language').map((tg) => (LANG_NAME_TO_CODE as Record<string, string>)[tg.name.toLowerCase()]).filter(Boolean);
  const groups = tags.filter((tg) => tg.type === 'group').map((tg) => tg.name);
  return { ...(codes.length === 1 ? { language: codes[0] } : {}), ...(groups.length ? { groups } : {}) };
}

/** A version's name in its list: "English - All groups", "English - Home Hero Scans"; one that says nothing by what its
 * series' tags say (`own`), else "Unknown language". */
export function versionLabel(t: Translate, v: Version, own: MemberFields = {}): string {
  const lang = getLang();
  if (v.every) return `${languageName(v.language, lang)} - ${t('ver.every')}`;
  return versionName(v, lang) || versionName(own, lang) || t('ver.unknown');
}

/** What a gallery joined into version `v` is said to be: in that version. */
export const fieldsOf = (v: Version | null): MemberFields => (!v ? {} : v.version ? { version: v.version }
  : { ...(v.language ? { language: v.language } : {}), ...(v.groups.length ? { groups: v.groups } : {}) });

/** Whose release a member is, where the version shown holds several: its groups, and its language where that is another. */
export const releaseLabel = (m: MemberFields, shown: Version | null): string => (!shown?.every ? ''
  : versionName({ groups: m.groups, ...(m.language && m.language !== shown.language ? { language: m.language } : {}) }, getLang()));
