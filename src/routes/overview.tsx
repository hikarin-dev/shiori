// overview.tsx — a gallery's or a series' overview, the landing before the reader, as the one page
// draws it (at /overview?g=, which 1.3's page answered until the switch): the header's parts (the page menu,
// Settings), the hero (./overview/hero.tsx: the cover and its backdrop, the titles, the actions, the
// details, the tags), the heading over the list (a series' chapters/volumes switch with its count, a
// gallery's pages with theirs), a series' rows (./overview/rows.tsx) or a gallery's page grid, the
// add-a-chapter bar, and the import batches' tracker (1.3's #ovImports).
//
// Its buttons (./overview/actions.ts): the heart, Edit and edit mode (the titles typed in, the tags
// edited), Archive now, Move; a row's arrows, download and Replace, translate with its Stop, Revert and
// "Re-run from…", detach and delete. What a press opens is loaded at its first use: the re-run menu,
// the tag editor, Replace's file input. A row's grip drags it to another place (@/lib/row-drag.ts,
// loaded at the first press on a grip); the add bar adds a gallery of the library or files dropped on it
// as the next chapters (./overview/add-bar.tsx; what it finds and draws, and the drop's reading, loaded
// at their first use), the batch then followed by the tracker.
//
// What it shows is data (T4): the page's frame (which gallery, a series or not, its members, the
// series' title) and the tags' counts are queries (./overview/data.ts), each member's gallery its own
// entry in the app's cache, which the library's change feed keeps up to date (lib/gallery.ts): one
// chapter changing draws its row alone; the series changing (here or in another context) reads the
// frame again and draws what differs, a row that moved sliding to its place. Nothing on the page is
// patched by hand, but for the page grids' tiles, which the thumbnail engine makes inside an element
// React leaves alone (src/lib/page-thumbs.ts, 1.3's own engine moved: a long gallery has thousands).
// Covers are the page's store (./overview/covers.ts), jobs on rows the page's job store
// (./overview/jobs.ts), each outside React and read by the part that shows them.
//
// Drawn on 1.3's sizes (overview.css, ./overview/overview.css).
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings } from 'lucide-react';
import * as api from '@lib/api.js';
import * as platform from '@lib/platform.js';
import { getLang } from '@lib/i18n.js';
import { canDownload, galleryLink, galleryShownId, ownDownloads, siteName } from '@lib/sites.js';
import { canDetachChapter, chapterNumberLabel, chapterTally } from '@lib/series.js';
import { normalizeTitle, pickSeriesTitle, pickTitle, seriesTitleObject } from '@lib/titles.js';
import { formatBytes, formatCompact, formatCount, formatMegapixels } from '@lib/format.js';
import { describePage } from '@lib/page-size.js';
import { memberKind } from '@lib/gallery-model.js';
import { safeExternalUrl } from '@lib/sanitize.js';
import { tagKey } from '@lib/tag-editor.js';
import { HeaderSlot } from '@/components/header-slot';
import type { RerunAsk } from '@/components/rerun-menu';
import { ImportTracker } from '@/components/import-tracker';
import { OrderButton } from '@/components/order-button';
import { VersionSelect } from '@/components/version-select';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageMenu } from '@/components/ui/page-menu';
import { Tabs, TabsList, TabsTab } from '@/components/ui/tabs';
import { Eyebrow } from '@/components/ui/text';
import { galleryQuery, queryClient } from '@/lib/gallery';
import { useT } from '@/lib/i18n';
import { createBatchStore } from '@/lib/import-batches';
import { readAgain } from '@/lib/library-query';
import { goTo, warmOnRest } from '@/lib/links';
import { dismissSince, noticeMark } from '@/lib/notice-store';
import { useShiftHeld } from '@/lib/modifiers';
import { useTitle } from '@/lib/title';
import { fieldsOf, releaseLabel, releaseOf, versionView } from '@/lib/versions';
import { overviewActions, type TagRef } from './overview/actions';
import { coverKey, createOverviewCovers, HERO_WIDTH, ROW_WIDTH } from './overview/covers';
import { shownCover } from '@/lib/covers';
import { followFrame, overviewKey, readFrame, readTagCounts, tagCountsKey, type Entity, type Frame, type Ref } from './overview/data';
import { Hero, type HeroOn, type HeroView } from './overview/hero';
import { AddBar, type AddBarDeps } from './overview/add-bar';
import { createChapterJobs } from './overview/jobs';
import type { RowDrag } from '@/lib/row-drag';
import { readerHref, rowsOpenedAt, usePageGrids } from './overview/grids';
import { PageGrid, useCover } from './overview/parts';
import { prefs, useChapterOrder, useSeriesView } from './overview/prefs';
import { ChapterList, ChapterRow, type RowDeps, type RowOn } from './overview/rows';
import { useRunners } from './overview/runners';
import { altTitle, chapterJob, heroMeta, rowActions, rowView, shownKind, tableTags, tagRows, type Formats, type Member } from './overview/view';
import './overview/overview.css';

// What a press opens, loaded the first time it is asked for (the page draws none of it at rest).
const rerunMenu = () => import('@/components/rerun-menu');
const rowDrag = () => import('@/lib/row-drag');
const RerunMenu = lazy(() => rerunMenu().then((m) => ({ default: m.RerunMenu })));
const TagEditor = lazy(() => import('@/components/tag-editor').then((m) => ({ default: m.TagEditor })));

// What the page reads before it can draw its hero (its frame, then its tags' counts), asked for into the
// cache: as a link to it is pressed, and before the router shows it (app.tsx: the page held back until
// they are in, a moment at most). The page then finds them there and draws whole in its first frame,
// with no "loading" between (1.3's page began its reads as its script ran).
export function warm(url: URL) {
  const g = url.searchParams.get('g');
  if (!g) return undefined;
  return queryClient.fetchQuery({ queryKey: overviewKey(g), queryFn: () => readFrame(queryClient, g), staleTime: Infinity }).then((frame) => {
    if (!frame.found) return undefined;
    const owner = queryClient.getQueryData<Entity | null>(galleryQuery(frame.ownerId).queryKey);
    const keys = tableTags(owner?.tags).map((tg) => tagKey(tg.type, tg.name) as string);
    return queryClient.prefetchQuery({ queryKey: tagCountsKey(keys), queryFn: () => readTagCounts(keys), staleTime: Infinity });
  });
}

// The covers of the overviews shown this session (./overview/covers.ts, `kept`).
const keptCovers = new Map<string, string>();

export default function Overview() {
  // 1.3's page's own title (overview.html).
  useTitle('Series');
  const t = useT();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { search, key: entry } = useLocation();
  const g = new URLSearchParams(search).get('g');
  const openRows = useMemo(() => rowsOpenedAt(entry), [entry]);

  // ── The page's stores: covers, jobs on rows, the page grids' engine, the import batches ──
  const [covers] = useState(() => createOverviewCovers({ rpc: platform.rpc, onControl: platform.onControl, kept: keptCovers, shown: shownCover }));
  useEffect(() => { covers.start(); return () => covers.stop(); }, [covers]);
  const [jobs] = useState(() => createChapterJobs({ jobs: platform.jobs as never, now: Date.now, reread: (gid) => { readAgain(client, gid).catch(() => {}); } }));
  useEffect(() => { jobs.start(); return () => jobs.stop(); }, [jobs]);
  const grids = usePageGrids(t);
  const [batches] = useState(createBatchStore);
  useEffect(() => { batches.start(); return () => batches.stop(); }, [batches]);
  useEffect(() => { prefs.start(); return () => prefs.stop(); }, []);
  const { sites, translatorOnline } = useRunners();
  // The questions the page asked go with it when it is left.
  useEffect(() => { const mark = noticeMark(); return () => dismissSince(mark); }, []);

  // ── The frame: which gallery, its members ──
  // Resolved from the owner the page found (1.3 kept it), from the address's gallery at first.
  const owner = useRef<{ g: string | null; id: string | null }>({ g, id: null });
  if (owner.current.g !== g) owner.current = { g, id: null };
  const frameQuery = useQuery({
    queryKey: overviewKey(g ?? ''), enabled: !!g, staleTime: Infinity,
    queryFn: async () => {
      const at = owner.current;
      const frame = await readFrame(client, at.id ?? g!, g!);
      if (frame.found && owner.current === at) at.id = frame.ownerId;
      return frame;
    },
  });
  // While a row is dragged the list is the one it was dragged in: a frame read meanwhile is drawn once the
  // drag is over (1.3's _renderAfterDrag); the drop's own order is drawn in its frame.
  const [held, setHeld] = useState<{ g: string | null; frame: Frame } | null>(null);
  const frame = (held?.g === g ? held.frame : null) ?? frameQuery.data;
  const refs: Ref[] = useMemo(() => (frame?.found ? frame.refs : []), [frame]);
  const ownerId = frame?.found ? frame.ownerId : null;
  const ids = useMemo(() => [...new Set([...(ownerId ? [ownerId] : []), ...refs.map((r) => r.id)])], [ownerId, refs]);
  // The frame read again when the library says the owner, the address's gallery or everything changed.
  const followed = useRef<string[]>([]);
  followed.current = [g ?? '', ownerId ?? ''];
  useEffect(() => followFrame(api.events.watch, () => followed.current,
    () => { client.invalidateQueries({ queryKey: overviewKey(g ?? '') }).catch(() => {}); }), [client, g]);

  // Every member's gallery (and the owner's), each from its own entry.
  const entities = useQueries({
    queries: ids.map((id) => ({ ...galleryQuery(id), staleTime: Infinity })),
    combine: (results) => results.map((r) => r.data as Entity | null | undefined),
  });
  const entityOf = useMemo(() => new Map(ids.map((id, i) => [id, entities[i] ?? null])), [ids, entities]);
  const ownerEntity = ownerId ? entityOf.get(ownerId) ?? null : null;
  const members: Member[] = useMemo(() => refs.map((r) => ({ ...r, entity: entityOf.get(r.id) ?? null })), [refs, entityOf]);

  // ── The version shown ── (a gallery alone has one too: another can be made for it, and galleries added there)
  const version = useMemo(() => versionView(refs, frame?.found ? frame.versions : [], frame?.found ? frame.version : null), [refs, frame]);
  const own = useMemo(() => releaseOf(ownerEntity?.tags), [ownerEntity?.tags]);
  const [loading, setLoading] = useState(false);

  // ── Chapters or volumes ──
  const view = useSeriesView();
  const [forced, setForced] = useState<string | null>(null);
  useEffect(() => setForced(null), [g]);
  const isSeries = !!(frame?.found && frame.isSeries);
  // A gallery alone in its own version is its pages; in another, that version's list.
  const listed = isSeries || !!version.shown?.empty;
  const kind = isSeries ? shownKind(version.members, view, forced, memberKind) : 'chapter';
  const chapters = useMemo(() => (isSeries ? version.members.filter((r) => memberKind(r) === kind) : version.members), [isSeries, version, kind]);
  // The list as it is shown: the last first, unless turned round. (Reading, and what a row's place saves, go by the series'.)
  const order = useChapterOrder();
  const rows = useMemo(() => (order === 'desc' ? chapters.toReversed() : chapters), [order, chapters]);
  const chooseView = (next: string) => {
    if (next === (kind === 'volume' ? 'volumes' : 'chapters')) return;
    setForced(next);
    prefs.set('seriesView', next);
  };

  // ── The tags' counts: read when the owner's tags change; the last table drawn stays until then ──
  const tags = useMemo(() => tableTags(ownerEntity?.tags), [ownerEntity?.tags]);
  const keys = useMemo(() => tags.map((tg) => tagKey(tg.type, tg.name) as string), [tags]);
  const counts = useQuery({ queryKey: tagCountsKey(keys), queryFn: () => readTagCounts(keys), enabled: !!frame?.found, staleTime: Infinity });
  const drawnTags = useRef<{ tags: Entity['tags']; counts: Map<string, number> } | null>(null);
  // (A record with no tags at all draws its empty table too: undefined is a value to have drawn.)
  if (counts.data && (!drawnTags.current || drawnTags.current.tags !== ownerEntity?.tags)) drawnTags.current = { tags: ownerEntity?.tags, counts: counts.data };

  // Places the gallery could move to: asked as the page shows (1.3's buildShell), and again whenever the
  // library's folders change while it shows (1.3 asked once).
  const [movable, setMovable] = useState(false);
  useEffect(() => {
    let live = true;
    const ask = () => { api.folders.list().then((places: { hidden?: boolean }[]) => { if (live) setMovable(places.filter((p) => !p.hidden).length >= 2); }, () => {}); };
    ask();
    const off = platform.control.on((msg: { type?: string }) => { if (msg?.type === 'FOLDERS_CHANGED') ask(); });
    return () => { live = false; off(); };
  }, []);

  // ── The cover ──
  const heroCover = useCover(covers, ownerId, { preferSeries: isSeries, width: HERO_WIDTH }, ownerEntity);

  // ── What the page draws ──
  const lang = getLang();
  const formats = useMemo<Formats>(() => ({
    t, lang, count: (n) => formatCount(n), bytes: (n) => formatBytes(n), compact: (n) => formatCompact(n),
    megapixels: (mp) => formatMegapixels(mp), describePage: describePage as Formats['describePage'], now: Date.now,
  }), [t, lang]);
  const hero = useMemo<HeroView | null>(() => {
    if (!frame?.found || !ownerId) return null;
    const heading = isSeries
      ? (pickSeriesTitle(frame.seriesTitle as never, ownerEntity as never, lang) || `#${ownerId}`)
      : (pickTitle(ownerEntity as never, lang) || `#${ownerId}`);
    const titles = isSeries ? (seriesTitleObject(frame.seriesTitle as never) || normalizeTitle(ownerEntity as never)) : normalizeTitle(ownerEntity as never);
    const source = galleryLink(ownerEntity as never, 1) as string;
    const drawn = drawnTags.current;
    const rows = drawn ? tagRows(drawn.tags, drawn.counts, tagKey as never, formats) : [];
    return {
      isSeries, ownerId, heading, fallback: pickTitle(ownerEntity as never, lang) || `#${ownerId}`,
      subtitle: altTitle(titles as never, heading, lang),
      startHref: readerHref((chapters.find((r) => !r.locked) || chapters[0] || refs[0]).id),
      favorite: !!ownerEntity?.favorite,
      download: isSeries && ownDownloads(ownerEntity?.source as never) && members.some((m) => !m.locked && !!m.entity && (canDownload(m.entity as never) as boolean)),
      archive: api.capabilities.archive ? { archived: members.every((m) => m.entity?.archived) } : null,
      movable,
      source: source ? { href: source, tip: `${siteName(ownerEntity?.source as never)}: ${source}` } : null,
      meta: heroMeta({ isSeries, owner: ownerEntity, uploadDate: frame.uploadDate, kind }, members, memberKind, chapterTally as never, formats),
      tags: rows.length ? rows : null,
    };
  }, [frame, ownerId, ownerEntity, isSeries, kind, chapters, refs, members, movable, formats, lang, sites, drawnTags.current]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Edit mode: off as the page shows a gallery (a change of address too, as 1.3's page loaded) ──
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [g]);

  // ── What the buttons do ──
  // What the handlers read when they run: the page as it shows now.
  const now = useRef({ g, frame, kind, version, order, entityOf, hero: null as HeroView | null, heroCover: null as string | null });
  now.current = { ...now.current, g, frame, kind, version, order, entityOf, heroCover };
  const [rerun, setRerun] = useState<RerunAsk | null>(null);
  const [tagging, setTagging] = useState<{ edit: TagRef | null } | null>(null);
  // Which of them has been opened: drawn from then on (closed, it keeps its place to close from).
  const [opened, setOpened] = useState({ rerun: false, tags: false });
  const open = (which: keyof typeof opened) => setOpened((was) => (was[which] ? was : { ...was, [which]: true }));
  // Replace's file input: made at its first use, gone with the page (1.3's ensureReplaceInput).
  const replaceInput = useRef<HTMLInputElement | null>(null);
  useEffect(() => () => { replaceInput.current?.remove(); replaceInput.current = null; }, []);
  const actions = useMemo(() => {
    // (The frame as the cache holds it: an edit of the page's own is on it before the page draws it.)
    const found = () => { const f = client.getQueryData<Frame>(overviewKey(now.current.g ?? '')); return f?.found ? f : null; };
    const made = overviewActions({
      client, jobs,
      key: () => now.current.g ?? '',
      frame: found,
      ownerId: () => owner.current.id ?? found()?.ownerId ?? null,
      setOwner: (id) => { owner.current.id = id; },
      kind: () => now.current.kind,
      shown: () => now.current.version.members,
      release: () => fieldsOf(now.current.version.shown),
      entity: (id) => now.current.entityOf.get(id) ?? null,
      cover: (id) => covers.get(coverKey(id, false, ROW_WIDTH)) ?? '',
      heroCover: () => now.current.heroCover ?? '',
      heading: () => now.current.hero?.heading ?? '',
      canDownload: (e) => canDownload(e as never) as boolean,
      pickFile: (gid) => {
        import('@lib/import-files.js').then(({ IMPORT_ACCEPT }) => {
          let input = replaceInput.current;
          if (!input) {
            input = replaceInput.current = document.createElement('input');
            input.type = 'file';
            input.id = 'replaceChapterInput';
            input.multiple = true;
            input.style.display = 'none';
            input.addEventListener('change', () => {
              const files = [...(input!.files ?? [])];
              const id = input!.dataset.gid;
              input!.value = '';
              if (files.length && id) made.replace(id, files).catch((err) => console.error(err));
            });
            document.body.appendChild(input);
          }
          input.accept = IMPORT_ACCEPT;
          input.dataset.gid = gid;
          input.click();
        }, () => {});
      },
      rerunMenu: (gid, anchor) => { rerunMenu().then((m) => m.rerunSteps(gid, anchor)).then((ask) => { open('rerun'); setRerun(ask); }, (err) => console.error(err)); },
      tagEditor: (tag) => { open('tags'); setTagging({ edit: tag }); },
      home: () => navigate('/', { replace: true }),
    });
    return made;
  }, [client, jobs, covers]);   // eslint-disable-line react-hooks/exhaustive-deps
  const heroOn = useMemo<HeroOn>(() => ({
    favorite: actions.favorite, download: actions.downloadSeries, saveTitle: actions.saveOwnerTitle, archive: actions.archive, moveTo: actions.moveTo,
    tag: actions.tag, addTag: actions.addTag,
    edit: () => setEditing((was) => !was),
  }), [actions]);
  // ── The grip: a row dragged to another place (@/lib/row-drag.ts, loaded at the first press) ──
  const drag = useRef<{ current: RowDrag | null; pressed: boolean; left: boolean }>({ current: null, pressed: false, left: false });
  useEffect(() => {
    const d = drag.current;
    d.left = false;
    return () => { d.left = true; d.current?.cancel(); d.current = null; };
  }, []);
  const grip = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    const handle = e.currentTarget, row = handle.closest<HTMLElement>('.ch-row');
    if (e.button !== 0 || d.current || d.pressed || !row || (row.parentElement?.children.length ?? 0) < 2) return;
    e.preventDefault();
    const press = { pointerId: e.pointerId, clientY: e.clientY, pageY: e.clientY + scrollY };
    d.pressed = true;
    rowDrag().then(({ beginRowDrag }) => {
      d.pressed = false;
      if (d.left || !row.isConnected) return;
      d.current = beginRowDrag(press, handle, row, {
        onDrop: (shown) => actions.drop(now.current.order === 'desc' ? shown.toReversed() : shown),
        idOf: (r) => r.dataset.chapterId ?? '',
        bodyClass: 'ch-dragging',
        onEnd: () => { d.current = null; setHeld(null); },
      });
      if (d.current && now.current.frame) setHeld({ g: now.current.g, frame: now.current.frame });
    }, (err) => { d.pressed = false; console.error(err); });
  }, [actions]);
  const rowOn = useMemo<RowOn>(() => ({
    grip, step: (id, delta) => actions.step(id, now.current.order === 'desc' ? -delta : delta), download: actions.download, translate: actions.translate, rerun: actions.rerun,
    detach: actions.detach, delete: actions.delete, saveChapterTitle: actions.saveChapterTitle,
  }), [actions, grip]);

  // The add bar: a gallery of the library added, files dropped as the next chapters (./overview/add-bar.tsx).
  const addDeps = useMemo<AddBarDeps>(() => {
    const ownerOf = () => owner.current.id ?? (now.current.frame?.found ? now.current.frame.ownerId : null);
    return {
      t, covers, owner: ownerOf,
      onPick: (g) => { actions.addChapter(g).catch((err) => console.error(err)); },
      onDrop: (items) => { import('./overview/add-drop').then((m) => m.dropChapters(items, ownerOf, () => now.current.kind, () => fieldsOf(now.current.version.shown))).catch((err) => console.error(err)); },
    };
  }, [t, covers, actions]);

  const rowDeps = useMemo<RowDeps>(() => ({
    t, covers, jobs, grids, opened: openRows, on: rowOn,
    view: (ch, idx, e) => rowView(ch, idx, e, { pickTitle: pickTitle as never, chapterNumberLabel: chapterNumberLabel as never, memberKind, safeExternalUrl: safeExternalUrl as never, readerHref, shownId: galleryShownId as never, release: (c) => releaseLabel(c, version.shown) }, formats),
    actions: (e, job, held) => rowActions(e, job, !!e && (canDownload(e as never) as boolean), canDetachChapter(e as never) as boolean, formats, held),
    jobView: (job) => chapterJob(job, formats),
  }), [t, covers, jobs, grids, openRows, rowOn, formats, sites, version.shown?.key]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Keyboard use: a row's buttons stay up while one of them has keyboard focus ──
  // Not the focus a click leaves behind: the clicked row may slide away from the pointer (an arrow
  // press), and its buttons would stay up beside the hovered row's. A key other than a modifier marks
  // keyboard use, and a press of the pointer clears it (1.3's).
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let keyboard = false;
    const key = (e: KeyboardEvent) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) keyboard = true; };
    const press = () => { keyboard = false; };
    const focus = (e: FocusEvent) => {
      for (const box of document.querySelectorAll('.ch-actions.key-focus')) box.classList.remove('key-focus');
      if (keyboard) (e.target as Element | null)?.closest?.('.ch-actions')?.classList.add('key-focus');
    };
    const el = content.current;
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', press, true);
    el?.addEventListener('focusin', focus);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', press, true);
      el?.removeEventListener('focusin', focus);
    };
  }, []);
  const wrap = useRef<HTMLDivElement>(null);
  useShiftHeld(wrap);
  // Its links to the reader (Read, the cover and title, a chapter, a page tile) read the reader's opening ahead
  // when the pointer rests on one or one takes the focus (src/routes/reader.tsx warm): the reader then draws
  // with its first page.
  useEffect(() => (wrap.current ? warmOnRest(wrap.current) : undefined), []);

  now.current.hero = hero;
  const ready = !!frame && (!frame.found || (ownerEntity !== undefined && !!drawnTags.current));
  const totalPages = members.reduce((s, c) => s + (c.entity?.count || 0), 0);
  const numChars = String(Math.max(1, ...chapters.map((c, i) => String(chapterNumberLabel(c) ?? i + 1).length)));

  return (
    <>
      <HeaderSlot side="left"><span className="brand-sep">/</span><PageMenu page="overview" /></HeaderSlot>
      <HeaderSlot side="right">
        <Button id="settingsBtn" variant="ghost" size="icon" coarse="40" className="btn-settings" aria-label={t('nav.settings')} data-tip={t('nav.settings')}
          onClick={() => goTo(navigate, 'settings')}>
          <Settings className="size-[16px]" />
        </Button>
      </HeaderSlot>
      <div className="ov-wrap" ref={wrap}>
        <div id="ovContent" ref={content} className={editing ? 'ov-editing' : undefined} data-translator-offline={translatorOnline ? undefined : ''}>
          {!g || (frame && !frame.found) ? <EmptyState className="ov-empty">{t('ov.not_found')}</EmptyState>
            : !ready || !hero ? <EmptyState className="ov-loading">{t('ov.loading')}</EmptyState>
            : (
              <>
                <Hero t={t} view={hero} cover={heroCover} editing={editing} on={heroOn} />
                <div className="ov-list-head mb-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[8px]">
                <Eyebrow as="h2" size="md" className="ov-section-title m-0 flex grow items-baseline gap-[8px]" id="ovSection">
                  {listed ? (
                    <Tabs variant="underline" className="contents" value={kind === 'volume' ? 'volumes' : 'chapters'} onValueChange={chooseView}>
                      <TabsList className="ov-view-toggle">
                        <TabsTab value="chapters" className="ov-view" data-view="chapters">{t('ov.chapters')}</TabsTab>
                        <TabsTab value="volumes" className="ov-view" data-view="volumes">{t('ov.volumes')}</TabsTab>
                      </TabsList>
                    </Tabs>
                  ) : t('card.pages')}
                  <span className="ov-count">{formatCount(listed ? chapters.filter((r) => !r.locked).length : totalPages)}</span>
                </Eyebrow>
                {chapters.length > 1 && <OrderButton t={t} order={order} onChange={(next) => prefs.set('chapterOrder', next)} />}
                <VersionSelect t={t} versions={version.versions} shown={version.shown} own={own} busy={loading}
                  onPick={(v) => { actions.pickVersion(v, setLoading).catch((err) => console.error(err)); }}
                  onRename={editing ? (v) => { actions.renameVersion(v, version.versions, own).catch((err) => console.error(err)); } : undefined}
                  onAdd={editing ? () => { actions.addVersion(version.versions).catch((err) => console.error(err)); } : undefined} />
                </div>
                <div id="ovBody">
                  {version.shown?.empty ? (
                    <EmptyState variant="inline" size="md" id="versionEmpty" className="flex flex-col items-center gap-[12px]">
                      {t('ver.nothing')}
                      {version.shown.version && <Button variant="secondary" size="md" onClick={() => { actions.removeVersion(version.shown!).catch((err) => console.error(err)); }}>{t('ver.remove')}</Button>}
                    </EmptyState>
                  ) : isSeries ? (
                    <ChapterList way={order} order={rows.map((c) => `${c.id}:${!!entityOf.get(c.id)}`).join(',')} numChars={numChars}>
                      {rows.map((c, i) => {
                        const e = entityOf.get(c.id) ?? null;
                        return <ChapterRow key={`${c.id}:${!!e}`} chapter={c} idx={order === 'desc' ? rows.length - 1 - i : i} entity={e} first={i === 0} last={i === rows.length - 1} editing={editing} deps={rowDeps} />;
                      })}
                    </ChapterList>
                  ) : <PageGrid key={ownerId} engine={grids} gid={ownerId!} version={ownerEntity} className="ov-pages" id="ovPages" />}
                </div>
                <AddBar kind={kind} deps={addDeps} />
              </>
            )}
        </div>
        <ImportTracker store={batches} id="ovImports" className="mt-[16px]" />
      </div>
      <Suspense fallback={null}>
        {opened.rerun && <RerunMenu t={t} ask={rerun} onClose={() => setRerun(null)} onPick={(id, point, label) => { setRerun(null); actions.rerunFrom(id, point, label).catch(() => {}); }} />}
        {opened.tags && <TagEditor gid={tagging && ownerId} edit={tagging?.edit} onClose={() => setTagging(null)} />}
      </Suspense>
    </>
  );
}
