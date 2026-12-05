// Settings → Appearance: the app's theme, and dark or light for a theme that has both (Classic is dark
// only: its mode stays as it was kept, and shows again under another theme). A choice shows at once,
// on every page and in every tab, and is kept (src/lib/appearance.ts). And, for now, the themes' accent:
// a few colours to try in place of a theme's own (a CSS colour's name is not translated).
import { Select } from '@/components/ui/select';
import { SettingRow } from '@/components/ui/setting-row';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ACCENTS, THEMES, setAppearance, useAppearance, type Accent, type Mode, type Theme } from '@/lib/appearance';
import { useT } from '@/lib/i18n';
import { Section } from './parts';

// The select's value for the theme's own accent (an option's value is never empty).
const OWN = 'theme';
const ACCENT_NAME: Record<Exclude<Accent, ''>, string> = { lightcoral: 'Lightcoral #F07B89', palevioletred: 'Palevioletred #FE5C84', crimson: 'Crimson #D1265F', classic: '#ED2754' };

export function AppearancePanel() {
  const t = useT();
  const { theme, mode, accent } = useAppearance();
  const classic = theme === 'classic';
  return (
    <Section title={t('set.theme')}>
      <SettingRow description={t('set.theme_desc')}
        control={<Select id="themeSelect" data-value={theme} aria-label={t('set.theme')} value={theme} onValueChange={(next) => setAppearance({ theme: next as Theme })}
          options={THEMES.map((id) => ({ value: id, label: t(`set.theme_${id}`) }))} />} />
      <SettingRow label={t('set.mode')} description={t('set.mode_desc')}
        control={(
          <ToggleGroup id="modeToggle" data-value={classic ? 'dark' : mode} disabled={classic} value={classic ? 'dark' : mode} onValueChange={(next) => setAppearance({ mode: next as Mode })}>
            <ToggleGroupItem value="dark">{t('set.mode_dark')}</ToggleGroupItem>
            <ToggleGroupItem value="light">{t('set.mode_light')}</ToggleGroupItem>
          </ToggleGroup>
        )} />
      <SettingRow label={t('set.accent')} description={t('set.accent_desc')}
        control={<Select id="accentSelect" data-value={classic ? OWN : accent || OWN} aria-label={t('set.accent')} disabled={classic} value={classic ? OWN : accent || OWN}
          onValueChange={(next) => setAppearance({ accent: (next === OWN ? '' : next) as Accent })}
          options={ACCENTS.map((id) => ({ value: id || OWN, label: id === '' ? t('set.accent_theme') : id === 'classic' ? `${t('set.theme_classic')} ${ACCENT_NAME[id]}` : ACCENT_NAME[id] }))} />} />
    </Section>
  );
}
