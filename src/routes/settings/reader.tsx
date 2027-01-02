// Settings → Reader: the reader's switches and how a translated page is drawn, then Study Mode: a
// strip of a page, the original and its translation, each drawn as the choices below it say (as an
// image, or as text in its font, with furigana: study-preview.tsx), and those choices, in one column in
// a panel of 560px or less. Each saved as it changes, said so for 2.5 s in the study section's status
// line (1.3's one line for the panel). F24: the text options' radius 7 → 8. The text options are dimmed
// while the original shows as an image, at once (1.3 faded them, an opacity over text: rule 11).
import { useId } from 'react';
import { Image as ImageIcon, Type } from 'lucide-react';
import { cardVariants, Card } from '@/components/ui/card';
import { Select } from '@/components/ui/select';
import { SettingRow } from '@/components/ui/setting-row';
import { Switch } from '@/components/ui/switch';
import { Eyebrow } from '@/components/ui/text';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useDevMode } from '@/lib/dev-mode';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { threadOptions, gpuOptions, ramOptions } from '@/reader-x/advanced-options';
import { PrefSelect, PrefSwitch } from './library';
import { Section, SectionStatus, usePref, useStatus } from './parts';
import { StudyPreview } from './study-preview';

// An image-or-text choice of the study controls, its two halves an icon and a name.
function ImageOrText({ id, value, image, onChange, labelledBy }: { id: string; value: string; image: string; onChange: (value: string) => void; labelledBy: string }) {
  const t = useT();
  return (
    <ToggleGroup id={id} data-value={value} aria-labelledby={labelledBy} value={value} onValueChange={onChange} className="icon-choice">
      <ToggleGroupItem value={image}><ImageIcon aria-hidden strokeWidth={1.8} /><span>{t('set.image')}</span></ToggleGroupItem>
      <ToggleGroupItem value="text"><Type aria-hidden strokeWidth={1.8} /><span>{t('set.text')}</span></ToggleGroupItem>
    </ToggleGroup>
  );
}

const FONTS = [{ value: 'yasashisa', label: 'やさしさアンチック' }, { value: 'kiwi', label: 'Kiwi Maru' }];

export function ReaderPanel() {
  const t = useT();
  const ids = useId();
  const dev = useDevMode();
  const [status, show] = useStatus();
  const saved = () => show(t('common.saved'));
  const [display, setDisplay] = usePref<string>('readerTranslateDisplay');
  const [original, setOriginal] = usePref<string>('readerStudyOriginal');
  const [translation, setTranslation] = usePref<string>('readerStudyDisplay');
  const [font, setFont] = usePref<string>('readerStudySrcFont');
  const [furigana, setFurigana] = usePref<boolean>('readerFurigana');
  const asText = original === 'text';
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); saved(); };
  return (
    <>
      <Section title={t('set.nav_reader')}>
        <PrefSwitch pref="readerSkipOverview" label={t('set.skip_overview')} description={t('set.skip_overview_desc')} saved={saved} />
        <PrefSwitch pref="readerStripMode" label={t('set.strip_flow')} description={t('set.strip_flow_desc')} saved={saved} />
        <PrefSwitch pref="readerChapterDivider" label={t('set.ch_divider')} description={t('set.ch_divider_desc')} saved={saved} />
        <SettingRow label={t('set.tr_display')} description={t('set.tr_display_desc')} control={(
          <ToggleGroup id="readerTranslateDisplay" data-value={display} value={display} onValueChange={change(setDisplay)} className="choice-toggle">
            <ToggleGroupItem value="image">{t('set.image')}</ToggleGroupItem>
            <ToggleGroupItem value="text">{t('set.text')}</ToggleGroupItem>
          </ToggleGroup>
        )} />
      </Section>
      {/* The experimental reader engine and its advanced settings, in developer mode (plans/reader-engine-x.md §3b). */}
      {dev && <Section title={t('set.experimental')}>
        <PrefSwitch pref="readerEngineX" label={t('set.engine_x')} description={t('set.engine_x_desc')} saved={saved} />
        <PrefSelect pref="readerEngineXThreads" label={t('set.engine_x_threads')} description={t('set.engine_x_threads_desc')} saved={saved} options={threadOptions(t)} />
        <PrefSelect pref="readerEngineXGpu" label={t('set.engine_x_gpu')} description={t('set.engine_x_gpu_desc')} saved={saved} options={gpuOptions(t)} />
        <PrefSelect pref="readerEngineXRam" label={t('set.engine_x_ram')} description={t('set.engine_x_ram_desc')} saved={saved} options={ramOptions(t)} />
      </Section>}
      <Section title={t('set.study')}>
        <div className={cn('study-section-body flex w-full min-w-0 flex-col gap-[18px] p-[20px]', '@max-[480.02px]/settings-panel:p-[14px]')}>
          <StudyPreview original={original} translation={translation} font={font} furigana={furigana} />
          <div className={cn('study-control-grid grid min-w-0 grid-cols-2 gap-[14px]', '@max-[560.02px]/settings-panel:grid-cols-1')}>
            <Card variant="inset" className="study-control-group p-[14px]">
              <div id={`${ids}-original`} className="mb-[10px] text-11 font-bold text-foreground">{t('set.original')}</div>
              <ImageOrText id="readerStudyOriginal" value={original} image="image" onChange={change(setOriginal)} labelledBy={`${ids}-original`} />
              <fieldset id="studyTextOptions" disabled={!asText} aria-disabled={!asText}
                className={cn(cardVariants({ variant: 'inset' }), 'study-original-options mt-[13px] w-full px-[12px] pt-[11px] pb-[12px]', !asText && 'opacity-[.42]')}>
                <Eyebrow as="legend" className="px-[5px]">{t('set.text_options')}</Eyebrow>
                {/* One line: the font, and furigana at its end; two where the panel is too narrow for both. */}
                <div className="flex min-w-0 flex-wrap items-center gap-x-[18px] gap-y-[10px] text-10 text-muted-foreground">
                  <div className="flex min-w-0 flex-[999_1_170px] items-center gap-[10px]">
                    <span id={`${ids}-font`} className="shrink-0">{t('set.font')}</span>
                    <Select id="readerStudySrcFont" data-value={font} aria-labelledby={`${ids}-font`} options={FONTS} value={font} onValueChange={change(setFont)} disabled={!asText} />
                  </div>
                  <div className="flex flex-[1_0_auto] items-center justify-between gap-[10px]">
                    <span id={`${ids}-furigana`}>{t('set.study_furi')}</span>
                    {/* Dimmed with its options, not again on its own. */}
                    <Switch id="readerFurigana" aria-labelledby={`${ids}-furigana`} checked={furigana} onCheckedChange={change(setFurigana)} disabled={!asText} className="data-disabled:opacity-100" />
                  </div>
                </div>
              </fieldset>
            </Card>
            <Card variant="inset" className="study-control-group p-[14px]">
              <div id={`${ids}-translation`} className="mb-[10px] text-11 font-bold text-foreground">{t('set.translation_short')}</div>
              <ImageOrText id="readerStudyDisplay" value={translation} image="hardcoded_images" onChange={change(setTranslation)} labelledBy={`${ids}-translation`} />
            </Card>
          </div>
          <SectionStatus id="readerStatus" status={status} />
        </div>
      </Section>
    </>
  );
}
