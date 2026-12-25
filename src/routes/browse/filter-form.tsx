// The filters of a source's window (./filters.tsx), laid out as the source says (app/js/browse.js rowsOf): a row a filter,
// or two side by side (one under the other on a phone), a rule between rows. A filter by its kind and its look:
//
//   one, many     options to tick, as many on a line as the source says where their words fit there (`columns`); a one-of
//                 as a row of buttons (`segments`; a drop-down where they don't fit), else a drop-down; either, `search`: a
//                 box to type a name in, the chosen in it, the options that match under it
//   number, date, range     a box, or two (at least and at most; from and to)
//   words         that box for words of the person's own, the library's tags suggested
//   tags          options in groups by the kind of tag, each group under its name, a box that finds one among all; a press
//                 has titles with it, another leaves them out where the source can, and how several combine is said
//                 beside the name where it can be chosen
//   toggle, text  as a source's settings have them (components/choice.tsx)
//
// What is chosen stays quiet (the owner, 2026-12-25): the muted frame and the text colour, its box alone coloured.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { rowsOf } from '@lib/browse.js';
import { tagSuggestions } from '@lib/tag-editor.js';
import { Choice, Tick, Ticks, folds, type ChoiceValue } from '@/components/choice';
import { Collapsible } from '@/components/ui/collapsible';
import { Input, inputVariants } from '@/components/ui/input';
import { Listbox, ListboxOption, useCombobox } from '@/components/ui/listbox';
import { Tag } from '@/components/ui/tag';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TriStateToggle } from '@/components/ui/tri-state-toggle';
import type { Translate } from '@/lib/i18n';
import { usePhone } from '@/lib/phone';
import { cn } from '@/lib/utils';
import type { Filter, Way } from './data';
import './filter-form.css';

export type RangeValue = { from?: string | number; to?: string | number };
export type TagsValue = { in?: string[]; out?: string[]; match?: Way; matchOut?: Way };
export type Value = ChoiceValue | RangeValue | TagsValue | null;
type Named = { id: string; label: string; hint?: string };
type Names = { filter: (f: Filter) => string; option: (o: { id: string; name: string | null }) => string };

/** Whether what a filter holds comes and goes under the person's hand: a window with one is held by its top. */
export const changes = (f: Filter) => folds(f) || f.kind === 'tags' || f.kind === 'words' || f.look === 'search';

// The room a row's filter has: the window's, half of it beside another, a phone's.
const ROOM = { whole: 718, half: 349, phone: 300 };
// How many of `options` a line of `room` takes, `most` of them at most: as their words fit, a letter some 6.6px and 52 for the
// tick and the space round it (a hint wraps, into lines of some 24); fewer than asked for, a number that leaves no gap in the last line where there is one.
export function columnsIn(options: Named[], most: number, room: number): number {
  const n = options.length, longest = Math.max(...options.map((o) => Math.max(o.label.length, Math.min(o.hint?.length ?? 0, 24)))), want = Math.min(most, n);
  const fit = Math.max(1, Math.min(want, Math.floor((room + 6) / (longest * 6.6 + 52))));
  if (fit === want) return want;
  for (let c = fit; c > 1; c--) if (n % c === 0) return c;
  return fit;
}
const fitsInRow = (options: Named[], room: number) => options.length * (Math.max(...options.map((o) => o.label.length)) * 6.6 + 21) <= room;

export function FilterForm({ t, filters, layout, names, values, onChange }: {
  t: Translate; filters: Filter[]; layout?: string[][]; names: Names; values: Record<string, Value>; onChange: (id: string, value: Value) => void;
}) {
  const phone = usePhone();
  return (
    <div className="flex flex-col gap-[14px]">
      {(rowsOf(filters, layout) as Filter[][]).map((row) => (
        <div key={row[0].id} className="filter-row" data-pair={row.length > 1 || undefined}>
          {row.map((f) => (
            <Field key={f.id} t={t} f={f} names={names} room={phone ? ROOM.phone : row.length > 1 ? ROOM.half : ROOM.whole}
              value={values[f.id] ?? f.default} onChange={(v) => onChange(f.id, v)} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Field({ t, f, names, room, value, onChange }: { t: Translate; f: Filter; names: Names; room: number; value: Value; onChange: (value: Value) => void }) {
  const name = names.filter(f), id = `browseFilter-${f.id}`;
  const options: Named[] | undefined = f.options?.map((o) => ({ id: o.id, label: names.option(o), hint: o.hint }));
  const own = control();
  return (
    <Choice name={name} id={id} choice={f.id} kind={f.kind} options={options} value={(value ?? '') as ChoiceValue} onChange={onChange}
      columns={f.kind === 'many' && options ? columnsIn(options, f.columns ?? 4, room) : undefined}
      beside={f.kind === 'tags' && <Ways t={t} f={f} value={(value ?? {}) as TagsValue} onChange={onChange} />}>
      {own}
    </Choice>
  );

  function control(): ReactNode {
    if (f.kind === 'one' && f.look === 'segments' && fitsInRow(options!, room)) return <Segments id={id} name={name} options={options!} value={String(value)} onChange={onChange} />;
    if (f.kind === 'one' && f.look === 'search') return <Pick t={t} id={id} name={name} options={options!} chosen={value === f.default ? [] : [String(value)]} onChange={(v) => onChange(v.at(-1) ?? f.default)} />;
    if (f.kind === 'many' && f.look === 'search') return <Pick t={t} id={id} name={name} options={options!} chosen={(value ?? []) as string[]} onChange={onChange} />;
    if (f.kind === 'words') return <Pick t={t} id={id} name={name} chosen={(value ?? []) as string[]} onChange={onChange} />;
    if (f.kind === 'date') return <Input id={id} type="date" aria-label={name} value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
    if (f.kind === 'number') return <Count id={id} name={name} f={f} says={t(f.of === 'year' ? 'filter.any' : 'filter.least')} value={value as string} onChange={onChange} />;
    if (f.kind === 'range') return <Between t={t} id={id} name={name} f={f} value={(value ?? {}) as RangeValue} onChange={onChange} />;
    if (f.kind === 'tags') return <Tags t={t} id={id} f={f} name={name} names={names} room={room} value={(value ?? {}) as TagsValue} onChange={onChange} />;
    return undefined;
  }
}

function Segments({ id, name, options, value, onChange }: { id: string; name: string; options: Named[]; value: string; onChange: (value: string) => void }) {
  return (
    <ToggleGroup id={id} aria-label={name} value={value} onValueChange={onChange}>
      {options.map((o) => <ToggleGroupItem key={o.id} value={o.id} data-value={o.id} data-tip-cut={o.label}><span className="truncate">{o.label}</span></ToggleGroupItem>)}
    </ToggleGroup>
  );
}

function Count({ id, name, f, says, value, onChange }: { id: string; name: string; f: Filter; says: string; value?: string | number; onChange: (value: string) => void }) {
  return <Input id={id} type="number" inputMode="numeric" aria-label={`${name}, ${says}`} placeholder={says} min={f.min ?? 0} max={f.max} value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
}

function Between({ t, id, name, f, value, onChange }: { t: Translate; id: string; name: string; f: Filter; value: RangeValue; onChange: (value: RangeValue) => void }) {
  const says = f.of === 'number' ? ['filter.least', 'filter.most'] : ['filter.from', 'filter.to'];
  return (
    <div className="flex items-center gap-[8px]">
      {(['from', 'to'] as const).map((end, i) => [
        i > 0 && <span key="to" aria-hidden className="text-muted-foreground">–</span>,
        f.of === 'date'
          ? <Input key={end} id={`${id}-${end}`} type="date" aria-label={`${name}, ${t(says[i])}`} value={String(value[end] ?? '')} onChange={(e) => onChange({ ...value, [end]: e.currentTarget.value })} />
          : <Count key={end} id={`${id}-${end}`} name={name} f={f} says={t(says[i])} value={value[end]} onChange={(v) => onChange({ ...value, [end]: v })} />,
      ])}
    </div>
  );
}

// The library's tags, the most used first, for words of the person's own: read once a window has such a box.
type Suggested = { name: string; n: number };
function useTags(wanted: boolean): Named[] {
  const [tags, setTags] = useState<Named[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    Promise.all(['tag', 'tag:female', 'tag:male'].map((type) => tagSuggestions(type) as Promise<Suggested[]>)).then((all) => {
      const counted = new Map<string, number>();
      for (const { name, n } of all.flat()) counted.set(name, (counted.get(name) ?? 0) + n);
      if (live) setTags([...counted].sort((a, b) => b[1] - a[1]).map(([name]) => ({ id: name, label: name })));
    }, () => {});
    return () => { live = false; };
  }, [wanted]);
  return tags;
}

const SHOWN = 60;
/** A box to type a name in: one of `options`, or, without them, any words. What is chosen stands in it, each taken out by a press. */
function Pick({ t, id, name, options, chosen, onChange }: { t: Translate; id: string; name: string; options?: Named[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  const listId = `${useId().replace(/[^a-zA-Z0-9]/g, '')}-list`;
  const [typed, setTyped] = useState('');
  const [live, setLive] = useState(false);
  // (Focus goes to it as a chosen one is taken out: its button goes, and the window would take the focus back a moment later.)
  const input = useRef<HTMLInputElement>(null);
  const suggested = useTags(!options);
  const plain = typed.trim().toLowerCase();
  const left = (options ?? suggested).filter((o) => !chosen.includes(o.id));
  const matched = plain ? [...left.filter((o) => o.label.toLowerCase().startsWith(plain)), ...left.filter((o) => !o.label.toLowerCase().startsWith(plain) && o.label.toLowerCase().includes(plain))] : options ? left : [];
  const found = matched.slice(0, SHOWN), open = live && found.length > 0;
  const add = (word: string) => { onChange([...chosen, word]); setTyped(''); setLive(!!options); };
  const { active, optionId, inputProps } = useCombobox({ id: listId, count: found.length, open, onPick: (i) => add(found[i].id), onClose: () => setLive(false), onOpen: () => setLive(true) });
  const typedIn = () => { const words = typed.split(',').map((w) => w.trim()).filter((w) => w && !chosen.includes(w)); if (words.length) onChange([...chosen, ...words]); setTyped(''); };
  const onKeyDown = (e: KeyboardEvent) => {
    inputProps.onKeyDown(e);
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && typed.trim()) { e.preventDefault(); if (options) { if (found.length) add(found[0].id); } else typedIn(); }
    else if (e.key === ',' && !options) { e.preventDefault(); typedIn(); }
    else if (e.key === 'Backspace' && !typed && chosen.length) onChange(chosen.slice(0, -1));
  };
  const labelOf = (one: string) => options?.find((o) => o.id === one)?.label ?? one;
  return (
    <div className="relative">
      <div className={cn(inputVariants({ variant: 'field', size: 'default' }), 'flex cursor-text flex-wrap items-center gap-[5px] py-[5px] has-[input:focus]:border-transparent has-[input:focus]:outline-ring')}
        onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
        {chosen.map((one) => (
          <Tag key={one} size="sm" className="inline-flex max-w-full items-center gap-[5px]" aria-label={t('filter.remove', { name: labelOf(one) })} onClick={() => { onChange(chosen.filter((x) => x !== one)); input.current?.focus(); }}>
            <span className="truncate">{labelOf(one)}</span><X aria-hidden className="size-[11px] shrink-0" />
          </Tag>
        ))}
        <input ref={input} id={id} aria-label={name} placeholder={chosen.length ? '' : t(options ? 'filter.any' : 'filter.type_tag')} autoComplete="off" spellCheck={false} value={typed} {...inputProps}
          className="h-[24px] min-w-[80px] flex-1 border-0 bg-transparent p-0 text-12 text-foreground outline-none"
          onChange={(e) => { setTyped(e.currentTarget.value); setLive(true); }} onPointerDown={() => setLive(true)}
          onBlur={() => { setLive(false); if (options) setTyped(''); else typedIn(); }} onKeyDown={onKeyDown} />
      </div>
      {open && (
        <Listbox id={listId} variant="tag" className="absolute top-[calc(100%+4px)] right-0 left-0 z-[5] max-h-[196px]">
          {found.map((o, i) => <ListboxOption key={o.id} id={optionId(i)} active={i === active} onPick={() => add(o.id)}><span className="min-w-0 flex-1 truncate">{o.label}</span></ListboxOption>)}
        </Listbox>
      )}
    </div>
  );
}

// How several chosen combine, and several left out, where the source takes both ways.
function Ways({ t, f, value, onChange }: { t: Translate; f: Filter; value: TagsValue; onChange: (value: TagsValue) => void }) {
  const both = f.match!.length > 1 && f.matchOut!.length > 1;
  const one = (key: 'match' | 'matchOut', says: string) => f[key]!.length > 1 && (
    <span key={key} className="flex items-center gap-[8px] whitespace-nowrap" data-way={key}>
      {both && t(says)}
      <ToggleGroup aria-label={t(says)} value={value[key] ?? f[key]![0]} onValueChange={(way) => onChange({ ...value, [key]: way as Way })}>
        {f[key]!.map((way) => <ToggleGroupItem key={way} value={way} data-value={way}>{t(way === 'all' ? 'filter.all_of' : 'filter.any_of')}</ToggleGroupItem>)}
      </ToggleGroup>
    </span>
  );
  const ways = [one('match', 'filter.has'), one('matchOut', 'filter.leaves_out')].filter(Boolean);
  return ways.length ? <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[6px] text-11.5 text-muted-foreground">{ways}</div> : null;
}

function Tags({ t, id, f, name, names, room, value, onChange }: { t: Translate; id: string; f: Filter; name: string; names: Names; room: number; value: TagsValue; onChange: (value: TagsValue) => void }) {
  const [typed, setTyped] = useState('');
  const groups = f.groups!.map((g) => ({ id: g.id, label: names.option(g), options: g.options.map((o): Named => ({ id: o.id, label: names.option(o) })) }));
  const within = value.in ?? [], out = value.out ?? [];
  // Open at first: the first group, those short enough to pass by, and any with something chosen.
  const [open, setOpen] = useState(() => Object.fromEntries(groups.map((g, i) => [g.id, i === 0 || g.options.length <= 10 || g.options.some((o) => within.includes(o.id) || out.includes(o.id))])));
  const plain = typed.trim().toLowerCase();
  const stateOf = (one: string) => (within.includes(one) ? 'include' : out.includes(one) ? 'exclude' : 'off');
  const set = (one: string, state: string) => onChange({ ...value,
    in: state === 'include' ? [...within, one] : within.filter((x) => x !== one), out: state === 'exclude' ? [...out, one] : out.filter((x) => x !== one) });
  const many = groups.reduce((n, g) => n + g.options.length, 0) > 10;
  return (
    <div id={id} role="group" aria-label={name} className="flex flex-col gap-[12px]">
      {(many || f.exclude) && (
        <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[6px] text-11.5 text-muted-foreground">
          {many && <Input id={`${id}-find`} className="w-[200px] max-w-full" aria-label={t('filter.find_tag')} placeholder={t('filter.find_tag')} autoComplete="off" spellCheck={false} value={typed}
            onChange={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); setTyped(''); } }} />}
          {f.exclude && <span>{t('filter.tag_hint')}</span>}
        </div>
      )}
      {groups.map((g) => {
        const shown = plain ? g.options.filter((o) => o.label.toLowerCase().includes(plain)) : g.options;
        const picked = g.options.filter((o) => stateOf(o.id) !== 'off').length;
        const grid = (
          <Ticks columns={columnsIn(g.options, f.columns ?? 5, room)}>
            {shown.map((o) => (f.exclude
              ? <TriStateToggle key={o.id} tone="quiet" value={stateOf(o.id)} label={o.label} data-value={o.id} data-tip-cut={o.label} onValueChange={(state) => set(o.id, state)} />
              : <Tick key={o.id} option={o} on={within.includes(o.id)} onChange={(on) => set(o.id, on ? 'include' : 'off')} />))}
          </Ticks>
        );
        if (groups.length === 1) return <div key={g.id} data-group={g.id}>{grid}</div>;
        return (
          <div key={g.id} data-group={g.id} hidden={!shown.length}>
            <Collapsible variant="section" panelClassName="pt-[8px]" open={!!plain || open[g.id]} onOpenChange={(on) => setOpen((o) => ({ ...o, [g.id]: on }))}
              title={<>{g.label}{picked > 0 && <span className="choice-count ml-[6px] text-foreground">{picked}</span>}</>}>{grid}</Collapsible>
          </div>
        );
      })}
    </div>
  );
}
