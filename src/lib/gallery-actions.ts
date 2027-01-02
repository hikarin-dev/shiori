// gallery-actions.ts — what a press on a gallery's button asks and says, stated once for every page
// that shows the button (the library's cards, the overview's rows): the questions, through the app's
// dialogs (notice.js's, drawn by the notice host), how a dialog names the gallery, and the intents
// forwarded to whatever runs things (1.3's messages, their fields in 1.3's order). The app decides
// nothing about fetching: a press is forwarded as it is. What a page shows while a press has no answer
// is the page's own (the library's cards and the overview's rows hold their buttons differently).
import * as platform from '@lib/platform.js';
import { t as translate, getLang } from '@lib/i18n.js';
import { chooseQuality, quality as qualityOf } from '@lib/browse.js';
import { formatCount } from '@lib/format.js';
import { pickSeriesTitle, pickTitle } from '@lib/titles.js';
import { pages, personal } from '@lib/api.js';
import { translatesAgain } from '@lib/page-data.js';
import { hasTranslation } from '@lib/page-image.js';
import { pagesAllowed, pagesThatFit, pageWeight, usageLine } from '@lib/translate-usage.js';
import type { Choice, List, Lists } from './notice-store';
import { NEXT, lastRead, planOf, type Left, type Listed, type Plan, type Step } from './download-plan';
import { askUsage, usageFormat } from './usage';
import { emptyTag, versionLabel, type Version } from './versions';
import { alertDialog, choiceDialog, confirmDialog, promptDialog } from '@lib/notice.js';

export type ShownGallery = {
  id: string; isSeries?: boolean; parentId?: unknown; linked?: boolean; source?: string; sourceId?: string | null; sourceUrl?: string;
  count?: number; numPages?: number; chapterCount?: number; chapters?: { id: string; title?: string; locked?: boolean }[] | null; translated?: boolean; favorite?: boolean;
  seriesTitle?: unknown; tags?: { type: string; name: string; url?: string }[]; [field: string]: unknown;
};

// notice.js's JSDoc leaves its fields loose; the page asks with these.
export type Ask = { title: string; body?: string; detail?: string | string[]; cover?: string; ok?: string; cancel?: string; danger?: boolean; warning?: boolean; tone?: string; value?: string; placeholder?: string };
export const confirmNotice = confirmDialog as unknown as (ask: Ask) => Promise<boolean>;
export const alertNotice = alertDialog as unknown as (ask: Ask) => Promise<void>;
export const promptNotice = promptDialog as unknown as (ask: Ask) => Promise<string | null>;
export const choose = choiceDialog as unknown as (ask: Ask & { choices?: Choice[]; checks: { name: string; label: string; checked?: boolean }[]; lists?: List[]; coming?: Promise<Lists>; relist?: (name: string, value: string) => Lists | Promise<Lists> | null })
  => Promise<{ value: string; checks: Record<string, boolean>; lists: Record<string, string> } | null>;
export const t = translate as (key: string, vars?: Record<string, string | number>) => string;
export const rpc = (msg: Record<string, unknown>) => platform.rpc(msg) as Promise<{ ok?: boolean } | null>;

// How a dialog names what it acts on: the title (the gallery's own, or the one the page shows it by: a
// chapter's in its series), then "#id · N pages" / "N chapters".
export const galleryDetail = (g: ShownGallery, title: string = pickTitle(g as never, getLang())) => {
  const id = g.sourceId || g.id;
  return [title || `#${id}`, t('dlg.detail_pages', { id, n: formatCount(g.count || 0) })];
};
export const seriesDetail = (g: ShownGallery) => [
  pickSeriesTitle(g.seriesTitle as never, g as never, getLang()) || `#${g.id}`,
  t('dlg.detail_chapters', { n: formatCount(g.chapterCount || g.chapters?.length || 0) }),
];

// What a question shows of the gallery: its detail lines and its cover ('' for none).
export type About = { detail: string[]; cover: string };

// Whether a gallery has every page its source lists: a download of it can only be "again".
export const isWhole = (g: ShownGallery) => (g.numPages ?? 0) > 0 && (g.count ?? 0) >= (g.numPages ?? 0);

// ── The questions: each resolves whether to go on ──
// The quality a download is in, of a source whose pictures come in more than one, till one is remembered (its settings
// change it). A gallery whose pages are in another has every page replaced: one with translations is asked about that.
// `overwrite`: agreed to (a download keeps such a gallery's quality otherwise: src/installed/downloads.ts).
export type How = { quality?: string; overwrite?: true };
export type { Step };
type Qualities = { options: { id: string; name: string }[]; chosen: string | null; held: string | null };
const qualities = (source?: string, gid: string | null = null) => (qualityOf as unknown as (source?: string, gid?: string | null) => Promise<Qualities | null>)(source, gid).catch(() => null);
const REMEMBER = () => [{ name: 'remember', label: t('dlg.quality_remember') }];
const qualityChoices = (offered: Qualities) => offered.options.map((o) => ({ value: o.id, label: o.name }));
async function decided(source: string, quality: string, remember: boolean): Promise<How> {
  // (Not kept, it is asked again next time.)
  if (remember) await (chooseQuality as (source: string, quality: string) => Promise<unknown>)(source, quality).catch(() => {});
  return { quality };
}
// What a download of a gallery is asked first: `again`, that its pages are all here (so many, or a series' every one), and its quality;
// one question where it is both. Resolves how it is to be done, or null: not to be.
export async function askDownload({ source, gid = null, about, again, translated = false }: { source?: string; gid?: string | null; about: About; again?: number | 'series'; translated?: boolean }): Promise<How | null> {
  const offered = await qualities(source, gid);
  const whole = again === undefined ? null : again === 'series' ? { title: t('dlg.redl_series_title'), body: t('dlg.redl_series_body'), ok: t('dlg.redl_ok') } : { title: t('dlg.redl_title'), body: t('dlg.redl_body', { n: formatCount(again) }), ok: t('dlg.redl_ok') };
  let how: How = {};
  if (offered && !offered.chosen) {
    const picked = await choose({ ...(whole ?? { title: t('dlg.quality_title'), ok: t('ov.download') }), ...about, choices: qualityChoices(offered), value: offered.held ?? offered.options[0].id, checks: REMEMBER() });
    if (!picked) return null;
    how = await decided(source!, picked.value, picked.checks.remember);
  } else if (whole && !(await confirmNotice({ ...whole, ...about }))) return null;
  const changes = offered?.held != null && (how.quality ?? offered.chosen) !== offered.held;
  if (!changes || !translated) return how;
  return await confirmNotice({ title: t('dlg.quality_translated_title'), body: t('dlg.quality_translated_body'), ...about, ok: t('ov.download'), danger: true }) ? { ...how, overwrite: true } : null;
}
// Pages to translate against what the account has left: 'all' when they fit (or nothing is limited),
// 'part' when the first of them were offered and taken, null when not to be: none left (told so), or
// the offer turned down. `every`: all the gallery's pages again, which is every one or none (a re-run
// starts from the first page each time); else those with no translation. The server holds it to the
// same either way (translate.js cuts what it sends): this says so before rather than after.
async function pagesLeftFor(gid: string, about: About, every = false): Promise<'all' | 'part' | null> {
  const usage = await askUsage().catch(() => null);
  const most = pagesAllowed(usage);
  if (most === Infinity) return 'all';
  const records = ((await pages.all(gid)) as { pageNum: number; blob?: unknown; dataUrl?: unknown }[])
    .filter((r) => (r.blob ?? r.dataUrl) && (every || !hasTranslation(r as never))).sort((a, b) => a.pageNum - b.pageNum);
  const sizes = usage!.megapixelsPerPage ? await pages.dimensions(gid) as Record<number, { w: number; h: number }> : {};
  const fit = pagesThatFit(usage, records.map((r) => pageWeight(usage, sizes[r.pageNum]!))).filter(Boolean).length;
  if (fit === records.length) return 'all';
  const inAll = usage!.left === null || usage!.left > most;   // held by one translation's limit, not by what is left
  const line = inAll ? t('usage.job_most', { n: formatCount(most) }) : usageLine(usage, usageFormat(t));
  if (!fit || every) {
    const needs = every ? `\n\n${t('usage.rerun_needs', { n: formatCount(records.length) })}` : '';
    await alertNotice({ title: t('usage.limit_reached'), body: line + needs, ...about });
    return null;
  }
  return await confirmNotice({ title: t('usage.part_title', { n: formatCount(fit) }),
    body: `${line}\n\n${t('usage.part_body', { n: formatCount(records.length - fit) })}`, ...about, ok: t('dlg.tr_ok') }) ? 'part' : null;
}
// The same for a page that asks nothing else first (a series' chapter chosen from its list).
export const askPagesLeft = async (gid: string, about: About) => !!(await pagesLeftFor(gid, about));

// A translation: none of a gallery with no pages (told so); a first one asked first, or the part of it there are pages left for.
export async function askTranslate(g: ShownGallery, about: About) {
  if (g.count === 0) {
    alertNotice({ title: t('dlg.no_pages_title'), body: t('dlg.no_pages_body'), detail: about.detail[0], cover: about.cover });
    return false;
  }
  const left = await pagesLeftFor(g.id, about);
  return left !== 'all' ? !!left : !!g.translated || confirmNotice({
    title: t('dlg.tr_title'), body: t('dlg.tr_body', { n: formatCount(g.count) }), detail: about.detail, cover: about.cover, ok: t('dlg.tr_ok'),
  });
}
// The originals back.
export const askRevert = (about: About) => confirmNotice({
  title: t('dlg.revert_title'), body: t('dlg.revert_body'), detail: about.detail, cover: about.cover, ok: t('dlg.revert_ok'), danger: true,
});
// A translation again from the step `point` of the re-run menu (`stage`, its name).
export const askRerun = async (gid: string, point: string, stage: string, about: About) => (!translatesAgain(point) || !!(await pagesLeftFor(gid, about, true))) && confirmNotice({
  title: t('dlg.rerun_title', { stage }), body: t('dlg.rerun_body'), detail: about.detail, cover: about.cover, ok: t('dlg.rerun_ok'),
});
// A gallery deleted; a linked one (its files Shiori didn't make) leaves the library, its files kept.
export const askDelete = (g: ShownGallery, about: About) => confirmNotice(g.linked
  ? { title: t('dlg.del_linked_title'), body: t('dlg.del_linked_body'), detail: about.detail, cover: about.cover, ok: t('dlg.del_linked_ok'), danger: true }
  : { title: t('dlg.del_gallery_title'), body: t('dlg.del_gallery_body'), detail: about.detail, cover: about.cover, ok: t('dlg.delete'), danger: true });
// A tag taken off (`kind`: its kind's name; `title`: the gallery's).
export const askRemoveTag = (kind: string, name: string, title: string, cover: string) => confirmNotice({
  title: t('dlg.tag_title'), body: t('dlg.tag_body'), detail: [`${kind} · ${name}`, title], cover, ok: t('dlg.tag_ok'), danger: true,
});
// A series' Download (the overview's, a library card's, a source's series on Browse): which of its chapters, from a
// dropdown (the owner, 2026-12-25): the next one, 5, 10 or 25 from where the person left off, the latest, or all of
// them (./download-plan.ts), under it how many that is. One with nothing to download says so in the list and can't be
// picked; the first that can is picked; All is asked once more, with how many. Over it, where the series has more than
// one version (`versions`), which one, the one shown picked: another's chapters are asked of `load` as it is picked
// (one that fails, said by `load`, is not picked). `series` may be a promise, for one whose chapters are still being
// read: the question shows at once, nothing to pick until they come (a failure closes it, as cancelled), its
// versions' place kept where it may have some (`versioned`); `unsure`: what is being read may be no series (a source's
// item its card says nothing of): no list drawn meanwhile, and named a Download, not a series'. The quality (above) is
// chosen in the same question. Resolves the chapters to download, in reading order (`all`: that it was All), and how,
// or null.
export type Series<T> = { chapters: Listed<T>[]; all?: Listed<T>[]; detail?: string[]; versions?: Version[]; version?: string };
type SeriesAsk<T> = { source?: string; series: Series<T> | Promise<Series<T>>; load?: (version: string) => Promise<Series<T>>; detail?: string | string[]; cover?: string; unsure?: boolean; versioned?: boolean };
async function planned<T>(series: Series<T>) {
  const list = series.chapters, marks = await personal.all() as Map<string, Left>, at = lastRead(list, marks), gid = at < 0 ? null : list[at]!.gid!;
  const stored = gid ? (await pages.list(gid) as { pageNum: number }[]).map((p) => p.pageNum) : [];
  return { series, plan: planOf(list, { all: series.all, at, left: gid ? marks.get(gid) : undefined, stored }) };
}
function choicesOf(plan: Plan<unknown> | null): List['options'] {
  const next = NEXT.map((n) => ({ value: `next-${n}`, label: n === 1 ? t('ov.dl_next') : t('ov.dl_next_n', { n }) }));
  return [...next, { value: 'latest', label: t('ov.dl_latest') }, { value: 'all', label: t('ov.dl_all') }].map((o) => {
    if (!plan) return { ...o, note: t('ov.dl_all_n', { n: '…' }) };
    const steps = plan[o.value]!, rest = steps.find((s) => s.from), n = formatCount(steps.length - (rest ? 1 : 0));
    if (!steps.length) { const none = t(next.some((x) => x.value === o.value) ? 'ov.dl_none' : 'ov.dl_saved'); return { ...o, disabled: true, tag: none, note: none }; }
    return { ...o, note: !rest ? t('ov.dl_all_n', { n }) : t(steps.length > 1 ? 'ov.dl_rest_n' : 'ov.dl_rest', { n, title: rest.title }) };
  });
}
export async function askSeriesDownload<T>({ source, series, load, detail, cover, unsure = false, versioned = false }: SeriesAsk<T>): Promise<{ steps: Step<T>[]; all: boolean; how: How } | null> {
  const pending = series instanceof Promise;
  const [found, first] = await Promise.all([unsure ? null : qualities(source), pending ? null : planned(series)]), offered = found?.chosen ? null : found;
  let now = first;
  const lists = (): Lists => {
    const { versions = [], version = '', detail: named } = now?.series ?? {}, chapters = choicesOf(now?.plan ?? null);
    const offeredVersions = versions.map((v) => ({ value: v.key, label: versionLabel(t, v), tag: emptyTag(t, v) }));
    return { ...(named ? { detail: named as Lists['detail'] } : {}), lists: [
      // (Its place taken while they were read: kept, though there be one alone.)
      ...(versions.length > 1 || (pending && versioned) ? [{ name: 'version', label: t('ver.version'), value: version, disabled: versions.length < 2,
        options: offeredVersions.length ? offeredVersions : [{ value: version, label: now ? '1' : '…' }] }] : []),
      { name: 'chapters', label: t('rd.chapters'), options: chapters, value: (chapters.find((o) => !o.disabled) ?? chapters[0]!).value },
      ...(offered ? [{ name: 'quality', label: t('dlg.quality_title'), options: qualityChoices(offered), value: offered.options[0]!.id }] : []),
    ] };
  };
  const come = async (coming: Promise<Series<T>>) => { now = await planned(await coming); return lists(); };
  const picked = await choose({ title: t(unsure ? 'ov.download' : 'ov.download_title'), detail, cover, ok: t('ov.download'), checks: offered ? REMEMBER() : [],
    ...(unsure ? {} : lists() as { lists: List[]; detail?: string[] }), ...(pending ? { coming: come(series) } : {}), relist: (name, value) => (name === 'version' && load ? come(load(value)) : null) });
  if (!picked) return null;
  const which = picked.lists.chapters!, all = which === 'all', steps = now!.plan[which]!;
  if (all && !(await confirmNotice({ title: t('ov.dl_all_title'), body: t('ov.dl_all_body', { n: formatCount(steps.length) }), ok: t('ov.download') }))) return null;
  return { steps, all, how: offered ? await decided(source!, picked.lists.quality!, picked.checks.remember!) : {} };
}

// ── The intents ──
export const intent = {
  // (`how.from`: its pages from that one on alone.)
  download: (g: ShownGallery, overwrite: boolean, how: How & { from?: number } = {}) => rpc({ type: 'CACHE_ALL_PAGES', galleryId: g.id, source: g.source, overwrite, ...how }),
  // `series`: a series' card's Stop, every chapter's download of it.
  stopDownload: (gid: string, series = false) => rpc({ type: 'STOP_JOB', galleryId: gid, kind: 'download', ...(series ? { series: true } : {}) }),
  translate: (gid: string, forceFrom?: string) => rpc({ type: 'TRANSLATE_GALLERY', galleryId: gid, ...(forceFrom ? { forceFrom } : {}) }),
  cancelTranslate: (gid: string) => rpc({ type: 'CANCEL_TRANSLATE', galleryId: gid }),
  revert: (gid: string) => rpc({ type: 'REVERT_GALLERY', galleryId: gid }),
};
