// Choice — one thing a source lets the person choose, by its kind, with its name over it: a one-of's Select, a many-of's
// options to tick (under its name, which opens and closes them, where they are more than ten; open at first where any is
// ticked, how many said beside the name), a toggle's switch, a number's or a text's field. A search's filters (routes/browse/filter-form.tsx) and a
// source's settings (routes/settings/source-settings.tsx) are lists of them; what each is called is theirs to say.
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Eyebrow } from '@/components/ui/text';
import './choice.css';

export type ChoiceValue = string | string[] | boolean | number;

/** Whether a choice's options are kept under its name, being too many to pass by: a dialog with one is held by its top. */
export const folds = ({ kind, options }: { kind: string; options?: readonly unknown[] | null }) => kind === 'many' && (options?.length ?? 0) > 10;

type Option = { id: string; label: string; hint?: string };

/** An option to tick: its name, and what it is in a line under it where the source says. */
export function Tick({ option: o, on, onChange }: { option: Option; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="choice-option" data-value={o.id} data-tip-cut={o.label}>
      <Checkbox checked={on} onCheckedChange={onChange} />
      <span className="flex min-w-0 flex-col"><span className="truncate">{o.label}</span>{o.hint && <span className="choice-hint">{o.hint}</span>}</span>
    </label>
  );
}
/** The grid options to tick stand in: `columns` to a line, else four, a phone's two. */
export const Ticks = ({ columns, ...props }: ComponentProps<'div'> & { columns?: number }) => <div className="choice-options" style={columns ? { '--columns': columns } as CSSProperties : undefined} {...props} />;

export function Choice({ name, id, choice, kind, options = [], min, max, columns, value, onChange, beside, children }: {
  name: string;
  /** The control's id on the page, and the choice's own (`data-choice`). */
  id: string; choice: string;
  kind: string; options?: Option[]; min?: number; max?: number;
  /** How many options to tick a line has (Ticks). */
  columns?: number;
  value: ChoiceValue; onChange: (value: ChoiceValue) => void;
  /** What stands at the end of its name's line. */
  beside?: ReactNode;
  /** What stands in the control's place, for a kind or a look that has none here (a key's, a filter's of numbers). */
  children?: ReactNode;
}) {
  const chosen = Array.isArray(value) ? value : [];
  const folded = !children && folds({ kind, options });
  const ticks = (
    <Ticks id={id} role="group" aria-label={name} columns={columns}>
      {options.map((o) => <Tick key={o.id} option={o} on={chosen.includes(o.id)} onChange={(on) => onChange(options.map((x) => x.id).filter((x) => (x === o.id ? on : chosen.includes(x))))} />)}
    </Ticks>
  );
  return (
    <div className="choice" data-choice={choice} data-kind={kind}>
      {kind !== 'toggle' && !folded && (beside ? <div className="flex flex-wrap items-center justify-between gap-x-[14px] gap-y-[6px]"><Eyebrow>{name}</Eyebrow>{beside}</div> : <Eyebrow>{name}</Eyebrow>)}
      {children || (kind === 'one' ? <Select id={id} aria-label={name} value={String(value)} options={options.map((o) => ({ value: o.id, label: o.label }))} onValueChange={(v) => onChange(v)} />
        : folded ? (
          <Collapsible variant="section" defaultOpen={chosen.length > 0} panelClassName="pt-[8px]"
            title={<>{name}{chosen.length > 0 && <span className="choice-count ml-[6px] text-foreground">{chosen.length}</span>}</>}>{ticks}</Collapsible>
        ) : kind === 'many' ? ticks : kind === 'toggle' ? (
          <label className="choice-toggle">
            <span className="min-w-0 flex-1">{name}</span>
            <Switch id={id} checked={value === true} onCheckedChange={(on) => onChange(on)} />
          </label>
        ) : kind === 'number' ? <Input id={id} type="number" aria-label={name} value={String(value)} min={min} max={max} onChange={(e) => { if (!Number.isNaN(e.currentTarget.valueAsNumber)) onChange(e.currentTarget.valueAsNumber); }} />
        : <Input id={id} aria-label={name} value={String(value)} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.currentTarget.value)} />)}
    </div>
  );
}
