// Settings → Appearance: the app's theme, dark or light, the accent, the navigation bar's style, the
// border style, the cards' covers and, on a phone, where its bar stands (the header's style not: it has none there), each a choice of its own that every theme takes. A choice shows at once, on every page
// and in every tab, and is kept (src/lib/appearance.ts).
import { Select } from '@/components/ui/select';
import { SettingRow } from '@/components/ui/setting-row';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ACCENTS, BORDERS, COVERS, DOCKS, MODES, NAVS, THEMES, setAppearance, useAppearance, type Appearance } from '@/lib/appearance';
import { canFullScreen, setFullScreen, useFullScreen } from '@/lib/full-screen';
import { useT } from '@/lib/i18n';
import { usePhone } from '@/lib/phone';
import { Section } from './parts';

// A choice of two or three, as segments: its values, each one's words under `${words}_${value}`.
function Segments<C extends 'mode' | 'nav' | 'border' | 'cover' | 'dock'>({ id, choice, values, words }: { id: string; choice: C; values: readonly Appearance[C][]; words: string }) {
  const t = useT();
  const value = useAppearance()[choice];
  return (
    <ToggleGroup id={id} data-value={value} value={value} onValueChange={(next) => setAppearance({ [choice]: next } as Partial<Appearance>)}>
      {values.map((v) => <ToggleGroupItem key={v} value={v}>{t(`${words}_${v}`)}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export function AppearancePanel() {
  const t = useT();
  const { theme, accent } = useAppearance();
  const phone = usePhone();
  const fullScreen = useFullScreen();
  return (
    <Section title={t('set.theme')}>
      <SettingRow description={t('set.theme_desc')}
        control={<Select id="themeSelect" data-value={theme} aria-label={t('set.theme')} value={theme} onValueChange={(next) => setAppearance({ theme: next as Appearance['theme'] })}
          options={THEMES.map((id) => ({ value: id, label: t(`set.theme_${id}`) }))} />} />
      <SettingRow label={t('set.mode')} description={t('set.mode_desc')} control={<Segments id="modeToggle" choice="mode" values={MODES} words="set.mode" />} />
      <SettingRow label={t('set.accent')} description={t('set.accent_desc')}
        control={<Select id="accentSelect" data-value={accent} aria-label={t('set.accent')} value={accent} onValueChange={(next) => setAppearance({ accent: next as Appearance['accent'] })}
          options={ACCENTS.map((id) => ({ value: id, label: t(`set.accent_${id}`) }))} />} />
      {phone
        ? <SettingRow label={t('set.bar')} description={t('set.dock_desc')} control={<Segments id="dockToggle" choice="dock" values={DOCKS} words="set.dock" />} />
        : <SettingRow label={t('set.bar')} description={t('set.bar_desc')} control={<Segments id="navToggle" choice="nav" values={NAVS} words="set.bar" />} />}
      {canFullScreen() && <SettingRow label={t('set.fullscreen')} description={t('set.fullscreen_desc')} control={<Switch id="fullScreen" checked={fullScreen} onCheckedChange={setFullScreen} />} />}
      <SettingRow label={t('set.border')} description={t('set.border_desc')} control={<Segments id="borderToggle" choice="border" values={BORDERS} words="set.border" />} />
      <SettingRow label={t('set.cover')} description={t('set.cover_desc')} control={<Segments id="coverToggle" choice="cover" values={COVERS} words="set.cover" />} />
    </Section>
  );
}
