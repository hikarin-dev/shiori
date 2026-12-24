// version-select.tsx — which version of a series is shown (its language and group: src/lib/versions.ts), on its overview and
// on an item of Browse: the app's Select, a version with nothing here yet said to be so after its name, and at the list's
// end "Add version…" where one can be made (`onAdd`). `busy`: the one picked is being loaded.
import { Plus } from 'lucide-react';
import { Select, type SelectOption } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import type { Translate } from '@/lib/i18n';
import { versionLabel, type MemberFields, type Version } from '@/lib/versions';

const ADD = '+';

export function VersionSelect({ t, versions, shown, own, busy = false, onPick, onAdd }: {
  t: Translate; versions: Version[]; shown: Version | null; own?: MemberFields; busy?: boolean; onPick: (v: Version) => void; onAdd?: () => void;
}) {
  const empty = (v: Version) => (v.empty ? <span className="ml-auto pl-[12px] text-11 text-muted-dim">{t('ver.empty')}</span> : undefined);
  const options: SelectOption[] = [
    ...versions.map((v) => ({ value: v.key, label: versionLabel(t, v, own), tag: empty(v) })),
    ...(onAdd ? [{ value: ADD, label: t('ver.add'), icon: <Plus className="size-[14px]" /> }] : []),
  ];
  return (
    <div className="version-pick flex min-w-0 items-center gap-[8px]">
      {busy && <Spinner size="sm" />}
      <Select variant="toolbar" size="toolbar" id="versionPick" className="max-w-full" aria-label={t('ver.version')} data-tip={t('ver.version')} disabled={busy}
        value={shown?.key ?? ''} options={options}
        onValueChange={(key) => { if (key === ADD) onAdd?.(); else { const v = versions.find((x) => x.key === key); if (v) onPick(v); } }} />
    </div>
  );
}
