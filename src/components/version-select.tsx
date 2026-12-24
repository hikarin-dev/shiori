// version-select.tsx — which version of a series is shown (its language and group: src/lib/versions.ts), on its overview and
// on an item of Browse: the app's Select, its list standing on its own as the page menu's (the owner, 2026-12-24), a
// version with nothing here yet said to be so after its name. `busy`: the one picked is being loaded. In edit mode alone
// (the owner, 2026-12-24): "Add version…" at the list's end (`onAdd`), a + in its place where there is one version and
// so nothing to choose; and a version pressed, the one shown too, renamed instead of shown (`onRename`; all of a language's
// together, no version of its own, is shown as ever).
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, type SelectOption } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import type { Translate } from '@/lib/i18n';
import { versionLabel, type MemberFields, type Version } from '@/lib/versions';

const ADD = '+';

export function VersionSelect({ t, versions, shown, own, busy = false, onPick, onAdd, onRename }: {
  t: Translate; versions: Version[]; shown: Version | null; own?: MemberFields; busy?: boolean; onPick: (v: Version) => void; onAdd?: () => void; onRename?: (v: Version) => void;
}) {
  if (versions.length < 2) {
    return onAdd ? (
      <div className="version-pick -my-[12px]">
        <Button id="versionAdd" variant="ghost" size="icon-md" coarse="40" aria-label={t('ver.add_title')} data-tip={t('ver.add_title')} onClick={onAdd}><Plus /></Button>
      </div>
    ) : null;
  }
  const press = (key: string) => {
    if (key === ADD) { onAdd?.(); return; }
    const v = versions.find((x) => x.key === key);
    if (v) (onRename && !v.every ? onRename : onPick)(v);
  };
  const empty = (v: Version) => (v.empty && !v.version ? <span className="ml-auto pl-[12px] text-11 text-muted-dim">{t('ver.empty')}</span> : undefined);
  const options: SelectOption[] = [
    ...versions.map((v) => ({ value: v.key, label: versionLabel(t, v, own), tag: empty(v) })),
    ...(onAdd ? [{ value: ADD, label: t('ver.add'), icon: <Plus className="size-[14px] shrink-0" />, className: 'whitespace-nowrap' }] : []),
  ];
  return (
    <div className="version-pick flex min-w-0 items-center gap-[8px]">
      {busy && <Spinner size="sm" />}
      <Select variant="toolbar" stand="end" id="versionPick" className="max-w-full" aria-label={t('ver.version')} data-tip={t('ver.version')} disabled={busy}
        value={shown?.key ?? ''} options={options}
        native={onRename ? false : undefined} onValueChange={press} onReselect={onRename && press} />
    </div>
  );
}
