// An installed source's settings (Settings → Extension, Sources: the gear on its row): a dialog of what the source lets
// the person choose, drawn from the source's own list of settings with the app's controls (components/choice.tsx), in the
// source's own words. Save keeps what was changed, all of it or none; Reset puts everything but a key back to where it
// stands unchosen; closing it otherwise changes nothing. A key is typed or pasted in, and never shown again: only that
// one is kept is known here, and it can be replaced or removed.
import { useState } from 'react';
import { getLang } from '@lib/i18n.js';
import { Choice, folds, type ChoiceValue } from '@/components/choice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useT } from '@/lib/i18n';

type Named = { name?: string; names?: Record<string, string> };
export type SourceSetting = {
  setting: Named & { id: string; kind: string; options?: (string | (Named & { id: string }))[]; min?: number; max?: number };
  value: ChoiceValue | null; default: ChoiceValue | null;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (n: Named, id: string) => n.names?.[getLang()] ?? n.name ?? id;
const EMPTY: Record<string, ChoiceValue> = { toggle: false, many: [] };

export function SourceSettings({ source, settings, save, onClose }: {
  source: string; settings: SourceSetting[];
  /** Keeps `values`, by setting (null: back to its default, or no key). Whether it did. */
  save: (values: Record<string, ChoiceValue | null>) => Promise<boolean>; onClose: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Record<string, ChoiceValue | null>>({});
  const [state, setState] = useState<'' | 'saving' | 'failed'>('');
  const put = (id: string, value: ChoiceValue | null) => { setState(''); setDraft((d) => ({ ...d, [id]: value })); };
  const at = ({ setting, value }: SourceSetting) => (setting.id in draft ? draft[setting.id] : value) ?? EMPTY[setting.kind] ?? '';

  const reset = () => { setState(''); setDraft((d) => ({ ...d, ...Object.fromEntries(settings.filter((s) => s.setting.kind !== 'secret').map((s) => [s.setting.id, s.default])) })); };
  const done = async () => {
    const values = Object.fromEntries(settings.flatMap((s): [string, ChoiceValue | null][] => {
      const { id, kind } = s.setting;
      if (!(id in draft)) return [];
      const now = draft[id];
      // (A key's field left empty changes nothing; Remove says null.)
      if (kind === 'secret') return now === '' || (now === null && !s.value) ? [] : [[id, now]];
      return same(now, s.value) ? [] : [[id, same(now, s.default) ? null : now]];
    }));
    if (!Object.keys(values).length) { onClose(); return; }
    setState('saving');
    if (await save(values)) onClose(); else setState('failed');
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent id="sourceSettings" size="xl" top={settings.some((s) => folds(s.setting))} aria-labelledby="sourceSettingsTitle">
        <DialogHeader><DialogTitle id="sourceSettingsTitle">{t('repo.settings_of', { source })}</DialogTitle></DialogHeader>
        <div className="flex flex-col gap-[14px]">
          {settings.map((s) => {
            const { setting } = s, id = `sourceSetting-${setting.id}`, now = at(s);
            // (No language ticked is every one: said. No quality chosen is asked at each download: its first option.)
            const all = setting.id === 'languages' && Array.isArray(now) && !now.length;
            const name = `${setting.id === 'quality' ? t('dlg.quality_title') : nameOf(setting, setting.id)}${all ? ` (${t('browse.option.all')})` : ''}`;
            const ask = setting.id === 'quality' && setting.kind === 'one' ? [{ id: '', label: t('repo.always_ask') }] : [];
            const kept = setting.kind === 'secret' && s.value === true && draft[setting.id] !== null;
            return (
              <Choice key={setting.id} name={name} id={id} choice={setting.id} kind={setting.kind} min={setting.min} max={setting.max}
                options={[...ask, ...(setting.options ?? []).map((o) => (typeof o === 'string' ? { id: o, label: o } : { id: o.id, label: nameOf(o, o.id) }))]}
                value={now} onChange={(value) => put(setting.id, ask.length && value === '' ? null : value)}>
                {setting.kind === 'secret' && (
                  <div className="flex gap-[8px]">
                    <Input id={id} type="password" autoComplete="off" spellCheck={false} aria-label={name} className="flex-1" placeholder={kept ? t('repo.key_kept') : undefined}
                      value={String(draft[setting.id] ?? '')} onChange={(e) => put(setting.id, e.currentTarget.value)} />
                    {kept && <Button variant="subtle" data-action="remove-key" onClick={() => put(setting.id, null)}>{t('browse.remove')}</Button>}
                  </div>
                )}
              </Choice>
            );
          })}
        </div>
        {state === 'failed' && <p role="alert" className="mt-[12px] mb-0 text-11.5 leading-[1.6] text-destructive">{t('repo.err.failed')}</p>}
        <DialogFooter>
          {settings.some((s) => s.setting.kind !== 'secret') && <Button id="sourceSettingsReset" onClick={reset}>{t('common.reset')}</Button>}
          <Button id="sourceSettingsSave" variant="primary" disabled={state === 'saving'} aria-busy={state === 'saving' || undefined} onClick={done}>{t('common.save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
