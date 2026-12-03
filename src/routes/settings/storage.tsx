// Settings → Storage: where the library is kept (./folders.tsx, and in the desktop app's window the
// archiving card), the library's backup (Export… asks which, Import…, Check…), the library upgrades
// (the stored layout; category and rating, only while something answers the bridge), how long pages read
// from Browse are kept, with the space they take and Clear (where there is something to browse, or such
// pages are kept), the sources' sign-ins (in the desktop app's window: ./accounts.tsx), the total disk writes with its Reset, and the danger zone (Clear All, Factory Reset: each
// asked twice, never while a backup runs in any window). A library kept by the desktop app has no upgrades,
// and seen from a site no stats either.
//
// What each says, asks and does is app/js/storage-settings.js's; a backup is
// backup-ui.js's (its progress window and questions are notice.js's), called as 1.3's page called it.
//
// Drawn as 1.3's: each a section of rows with a button at the end (under the words, full
// width, in a panel of 480px or less); the total in its framed figure, its tip the split by kind; Reset
// in a row of its own with its status line before it. The backup choice a dialog of two cards. §5.3
// S01/S11/S20: the buttons 36 on a 20px line, 12px (11px, 1.35); F17/S17: the choices one option card
// (no ground, 13px bold title, 46px); S16, F26–F28: the dialog's frame; F02: no press.
import { useEffect, useRef, useState } from 'react';
import * as api from '@lib/api.js';
import * as platform from '@lib/platform.js';
import { checkBackup, exportBackup, importBackups } from '@lib/backup-ui.js';
import { browsable } from '@lib/browsable.js';
import { formatBytes } from '@lib/format.js';
import { confirmDialog } from '@lib/notice.js';
import {
  DESK_WRITES_EVERY, FACTORY_RELOAD_MS, browserWrites, classifyAll, classifyStatus, clearLibrary, convertLayout, desktopWrites, factoryReset,
  layoutStatus, resetWrites, storageSections,
} from '@lib/storage-settings.js';
import { StatusText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { OptionCard } from '@/components/ui/option-card';
import { SettingRow } from '@/components/ui/setting-row';
import { Select } from '@/components/ui/select';
import { Stat } from '@/components/ui/stat';
import { useT } from '@/lib/i18n';
import { attachNativeBackupOnce } from '@/lib/native-backup';
import { AccountsSection } from './accounts';
import { ArchiveSection, FoldersSection } from './folders';
import { Section, SectionStatus, useStatus } from './parts';

const BACKUP_FILES = '.shi,.shioridb,.crdownload,.crswap,application/octet-stream,application/json';

export function StoragePanel() {
  const [sections] = useState(() => storageSections() as { upgrades: boolean; stats: boolean });
  // A backup the desktop app's window left by a reload: followed again, once a document.
  useEffect(attachNativeBackupOnce, []);
  return (
    <>
      <FoldersSection />
      <ArchiveSection />
      <BackupSection />
      <UpgradesSection shown={sections.upgrades} />
      <BrowseSection />
      <AccountsSection />
      <StatsSection shown={sections.stats} />
      <DangerSection />
    </>
  );
}

// ── Library Backup ─────────────────────────────────────────────────────────────────────────────

function BackupSection() {
  const t = useT();
  const [choosing, setChoosing] = useState(false);
  const importFile = useRef<HTMLInputElement>(null);
  const checkFile = useRef<HTMLInputElement>(null);
  // The file picked (the box emptied, so the same file can be picked again).
  const picked = (run: (file: File) => unknown) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) run(file);
  };
  // Each runs behind its own progress window (backup-ui.js), which says how it went.
  const make = (kind: 'metadata' | 'full') => { setChoosing(false); exportBackup(kind); };
  return (
    <Section title={t('set.backup')}>
      <SettingRow kind="action" label={t('set.export_backup')} description={t('set.export_backup_desc')}
        control={<Button id="exportBackupBtn" variant="solid" aria-haspopup="dialog" onClick={() => setChoosing(true)}>{t('common.export')}</Button>} />
      <SettingRow kind="action" label={t('set.import_backup')} description={t('set.import_backup_desc')}
        control={<Button id="importBackupBtn" variant="solid" onClick={() => importFile.current?.click()}>{t('common.import')}</Button>} />
      <SettingRow kind="action" label={t('set.check_backup')} description={t('set.check_backup_desc')}
        control={<Button id="checkBackupBtn" variant="solid" onClick={() => checkFile.current?.click()}>{t('common.check')}</Button>} />
      {/* (After the rows: a row follows a row to be ruled off from it.) */}
      <input type="file" id="backupImportFile" accept={BACKUP_FILES} hidden ref={importFile} onChange={picked((file) => importBackups([file]))} />
      <input type="file" id="backupCheckFile" accept={BACKUP_FILES} hidden ref={checkFile} onChange={picked((file) => checkBackup(file))} />
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent id="backupBox" size="sm" layout="sectioned" initialFocus={() => document.getElementById('backupMetaBtn')}>
          <DialogHeader>
            <div className="min-w-0">
              <DialogTitle id="backupTitle">{t('set.bk_title')}</DialogTitle>
              <DialogDescription>{t('set.bk_pick')}</DialogDescription>
            </div>
          </DialogHeader>
          <DialogBody className="backup-options flex flex-col gap-[9px]">
            <OptionCard id="backupMetaBtn" className="backup-choice" title={t('set.bk_meta')} onClick={() => make('metadata')} />
            <OptionCard id="backupFullBtn" className="backup-choice" title={t('set.bk_full')} onClick={() => make('full')} />
          </DialogBody>
          <DialogFooter>
            <Button id="backupCancelBtn" onClick={() => setChoosing(false)}>{t('common.cancel')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

// ── Library upgrades ───────────────────────────────────────────────────────────────────────────

type Layout = { text: string; remaining: boolean };
type Classify = { text: string; pending: number } | null;

function UpgradesSection({ shown }: { shown: boolean }) {
  const t = useT();
  const [layout, setLayout] = useState<Layout | null>(null);
  const [classify, setClassify] = useState<Classify>(null);
  const [converting, setConverting] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const readLayout = () => (layoutStatus() as Promise<Layout>).then((v) => { if (live.current) setLayout(v); }).catch(() => {});
  const readClassify = () => (classifyStatus() as Promise<Classify>).then((v) => { if (live.current) setClassify(v); }).catch(() => {});
  // Read as the panel is drawn, and again in another language (what each says is worded as it is read).
  useEffect(() => { live.current = true; readLayout(); readClassify(); }, [t]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Section id="upgradesSection" title={t('set.layout')} hidden={!shown}>
      <SettingRow kind="action" label={t('set.layout_name')} description={<span id="layoutStatus">{layout?.text ?? '—'}</span>}
        control={(
          <Button id="convertNowBtn" variant="solid" disabled={!layout?.remaining || converting}
            onClick={async () => { setConverting(true); try { await convertLayout(); await readLayout(); } finally { setConverting(false); } }}>{t('storage.now')}</Button>
        )} />
      {classify && (
        <SettingRow kind="action" id="classifyRow" label={t('set.classify_name')} description={<span id="classifyStatus">{classify.text}</span>}
          control={(
            <Button id="classifyNowBtn" variant="solid" disabled={!classify.pending || classifying}
              onClick={async () => { setClassifying(true); try { await classifyAll(); await readClassify(); } finally { setClassifying(false); } }}>{t('set.classify_now')}</Button>
          )} />
      )}
    </Section>
  );
}

// ── Pages read from Browse ─────────────────────────────────────────────────────────────────────

// How long they are kept after they were last read (api.temporary.keepFor), the choices.
const DAY = 86_400_000;
const KEEP_FOR: [string, number][] = [['1d', DAY], ['3d', 3 * DAY], ['1w', 7 * DAY], ['1m', 30 * DAY]];
const askToClear = confirmDialog as unknown as (ask: { title: string; body: string; ok: string; danger?: boolean }) => Promise<boolean>;
type Temporary = { keepFor: number; size: number; any: boolean };
const temporary = api.temporary as unknown as { keepFor(): Promise<number>; setKeepFor(ms: number): Promise<number>; size(): Promise<number>; list(): Promise<unknown[]>; clear(): Promise<string[]> };

function BrowseSection() {
  const t = useT();
  const [state, setState] = useState<Temporary | null>(null);
  const [status, show] = useStatus();
  const reread = useRef(() => {});
  // Read as the panel is drawn, and again whenever the library changes (one made, kept, removed or swept).
  useEffect(() => {
    let live = true;
    const read = reread.current = () => {
      Promise.all([temporary.keepFor(), temporary.size(), temporary.list()])
        .then(([keepFor, size, list]) => { if (live) setState({ keepFor, size, any: list.length > 0 }); }, () => {});
    };
    read();
    const off = api.events.watch(read);
    return () => { live = false; off(); };
  }, []);
  if (!state || !(browsable() || state.any)) return null;
  const options = KEEP_FOR.map(([key, ms]) => ({ value: String(ms), label: t(`set.browse_keep_${key}`) }));
  return (
    <Section id="browseSection" title={t('nav.browse')}>
      <SettingRow label={t('set.browse_keep')} description={<span id="browseSize">{t('set.browse_size', { size: formatBytes(state.size) })}</span>}
        control={(
          <Select id="browseKeepFor" data-value={String(state.keepFor)} options={options} value={String(state.keepFor)}
            onValueChange={async (v) => { await temporary.setKeepFor(Number(v)); reread.current(); }} />
        )} />
      <SettingRow kind="footer" className="actions-row">
        <StatusText id="browseStatus" tone={status.tone} shown={status.shown}>{status.text}</StatusText>
        <Button id="browseClearBtn" variant="danger" disabled={!state.any} onClick={async () => {
          if (!(await askToClear({ title: t('dlg.browse_clear_title'), body: t('dlg.browse_clear_body'), ok: t('set.browse_clear'), danger: true }))) return;
          await temporary.clear().catch(() => {});
          reread.current();
          show(t('set.browse_cleared'));
        }}>{t('set.browse_clear')}</Button>
      </SettingRow>
    </Section>
  );
}

// ── Stats ──────────────────────────────────────────────────────────────────────────────────────

type Writes = { total?: number; by?: Record<string, number> } | null;

// The total: this browser's, followed as it changes; a library kept as files' own count instead,
// read every 3 s while the page is visible.
function useWrites(): [{ text: string; tip: string } | null, () => void] {
  const [own, setOwn] = useState<Writes | undefined>(undefined);
  const [desk, setDesk] = useState<{ text: string; tip: string } | null>(null);
  const readDesk = useRef(() => {});
  useEffect(() => {
    let live = true;
    if (api.capabilities.archive) {
      const read = readDesk.current = () => { (desktopWrites() as Promise<{ text: string; tip: string } | null>).then((v) => { if (live && v) setDesk(v); }, () => {}); };
      read();
      const every = setInterval(() => { if (!document.hidden) read(); }, DESK_WRITES_EVERY);
      return () => { live = false; readDesk.current = () => {}; clearInterval(every); };
    }
    platform.writes.get().then((w: Writes) => { if (live) setOwn(w); }, () => {});
    const off = platform.writes.subscribe((w: Writes) => setOwn(w));
    return () => { live = false; off(); };
  }, []);
  const read = () => readDesk.current();
  if (api.capabilities.archive) return [desk, read];
  return [own === undefined ? null : browserWrites(own) as { text: string; tip: string }, read];
}

function StatsSection({ shown }: { shown: boolean }) {
  const t = useT();
  const [writes, readAgain] = useWrites();
  const [status, show] = useStatus();
  return (
    <Section id="statsSection" title={t('set.stats')} hidden={!shown}>
      <SettingRow kind="action" label={t('set.total_writes')} description={t(api.capabilities.archive ? 'set.writes_desk_desc' : 'set.total_writes_desc')}
        control={(
          // (At 480px of panel or less the figure stays its own width, at the row's start.)
          <div className="flex justify-end @max-[480.02px]/settings-panel:justify-start">
            <Stat variant="inline" id="totalWritesCount" className="writes-count" value={writes?.text ?? '—'} data-tip={writes?.tip || undefined} />
          </div>
        )} />
      <SettingRow kind="footer" className="actions-row">
        <StatusText id="writesStatus" tone={status.tone} shown={status.shown}>{status.text}</StatusText>
        <Button id="resetWritesBtn" variant="danger" onClick={async () => {
          if (!(await resetWrites())) return;
          readAgain();   // (a library kept as files' count, at once; this browser's follows by itself)
          show(t('set.writes_reset_done'));
        }}>{t('common.reset')}</Button>
      </SettingRow>
    </Section>
  );
}

// ── Danger Zone ────────────────────────────────────────────────────────────────────────────────

function DangerSection() {
  const t = useT();
  const [status, show] = useStatus();
  return (
    <Section title={<span className="danger-title text-destructive">{t('set.danger')}</span>}>
      <SettingRow kind="action" label={t('set.clear_all')} description={t('set.clear_all_desc')}
        control={<Button id="clearAllBtn" variant="danger" onClick={async () => { if (await clearLibrary()) show(t('set.clear_done')); }}>{t('set.clear_all_btn')}</Button>} />
      <SettingRow kind="action" label={t('set.factory_reset')} description={t('set.factory_reset_desc')}
        control={(
          <Button id="factoryResetBtn" variant="danger" onClick={async () => {
            if (!(await factoryReset())) return;
            show(t('set.factory_done'));
            setTimeout(() => location.reload(), FACTORY_RELOAD_MS);   // the page again, with defaults
          }}>{t('set.factory_reset_btn')}</Button>
        )} />
      <SectionStatus id="clearAllStatus" status={status} />
    </Section>
  );
}
