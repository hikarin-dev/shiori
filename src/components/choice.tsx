// Choice — one thing a source lets the person choose, by its kind, with its name over it: a one-of's Select, a many-of's
// options to tick, a toggle's switch, a number's or a text's field. A search's filters (routes/browse/filters.tsx) and a
// source's settings (routes/settings/source-settings.tsx) are lists of them; what each is called is theirs to say.
import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Eyebrow } from '@/components/ui/text';
import './choice.css';

export type ChoiceValue = string | string[] | boolean | number;

export function Choice({ name, id, choice, kind, options = [], min, max, value, onChange, children }: {
  name: string;
  /** The control's id on the page, and the choice's own (`data-choice`). */
  id: string; choice: string;
  kind: string; options?: { id: string; label: string }[]; min?: number; max?: number;
  value: ChoiceValue; onChange: (value: ChoiceValue) => void;
  /** What stands in the control's place, for a kind that has none here (a key's). */
  children?: ReactNode;
}) {
  const chosen = Array.isArray(value) ? value : [];
  return (
    <div className="choice" data-choice={choice} data-kind={kind}>
      {kind !== 'toggle' && <Eyebrow>{name}</Eyebrow>}
      {children || (kind === 'one' ? <Select id={id} aria-label={name} value={String(value)} options={options.map((o) => ({ value: o.id, label: o.label }))} onValueChange={(v) => onChange(v)} />
        : kind === 'many' ? (
          <div id={id} role="group" aria-label={name} className="choice-options">
            {options.map((o) => (
              <label key={o.id} className="choice-option" data-value={o.id}>
                <Checkbox checked={chosen.includes(o.id)} onCheckedChange={(on) => onChange(options.map((x) => x.id).filter((x) => (x === o.id ? on : chosen.includes(x))))} />
                <span className="min-w-0 truncate">{o.label}</span>
              </label>
            ))}
          </div>
        ) : kind === 'toggle' ? (
          <label className="choice-toggle">
            <span className="min-w-0 flex-1">{name}</span>
            <Switch id={id} checked={value === true} onCheckedChange={(on) => onChange(on)} />
          </label>
        ) : kind === 'number' ? <Input id={id} type="number" aria-label={name} value={String(value)} min={min} max={max} onChange={(e) => { if (!Number.isNaN(e.currentTarget.valueAsNumber)) onChange(e.currentTarget.valueAsNumber); }} />
        : <Input id={id} aria-label={name} value={String(value)} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.currentTarget.value)} />)}
    </div>
  );
}
