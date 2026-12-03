// A source's search's filters and order, beside a grid's heading (./place.tsx Heading), for a source that declares
// them (app/js/browse.js filtersOf, sortsOf; app/js/sources/README.md):
//
// Filters: a button (how many are set on it, pressed while any is) opening a dialog of the app's, as the library's
// filter is (../library/filter-dialog.tsx): a section a filter, by its kind (a one-of's Select, a many-of's options to
// tick, a toggle's switch, a text's field); Apply goes to the source's search with them (the query kept; with none, a
// filtered browse), Reset puts every one back to its default (Apply then goes to the search without them, or the
// list). Closing it otherwise changes nothing. Each a new entry, as a search is.
//
// Sort: while the grid is a search (or a filtered browse) of a source whose search takes an order, a Select of its
// orders, the first the source's own; another chosen goes to that search in it.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Funnel } from 'lucide-react';
import { valuesOf } from '@lib/browse.js';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Eyebrow } from '@/components/ui/text';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { addressOf, kindName, sources, type Filter, type How } from './data';

type Values = Record<string, string | string[] | boolean>;
const normal = valuesOf as unknown as (filters: Filter[], given?: Record<string, unknown>) => Values;
// A filter's values as the address keeps them (a list of strings each).
const addressed = (values: Values): Record<string, string[]> =>
  Object.fromEntries(Object.entries(values).map(([id, v]) => [id, Array.isArray(v) ? v : [typeof v === 'boolean' ? (v ? '1' : '0') : v]]));
const defaults = (filters: Filter[]): Values => Object.fromEntries(filters.map((f) => [f.id, f.default]));

type Place = { source: string; list: string; q?: string; how?: How };
const sourceOf = (id: string) => sources().find((s) => s.id === id);

// How many of the source's filters the address sets (not at their defaults).
export const filtersSet = (source: string, how?: How) => Object.keys(normal(sourceOf(source)?.filters ?? [], how?.filters)).length;

function Field({ filter, value, onChange }: { filter: Filter; value: string | string[] | boolean; onChange: (v: string | string[] | boolean) => void }) {
  const id = `browseFilter-${filter.id}`;
  if (filter.kind === 'one') {
    return <Select id={id} aria-label={filter.name} value={String(value)} options={filter.options!.map((o) => ({ value: o.id, label: o.name }))} onValueChange={(v) => onChange(v)} />;
  }
  if (filter.kind === 'many') {
    const chosen = value as string[];
    return (
      <div id={id} role="group" aria-label={filter.name} className="browse-filter-options grid grid-cols-4 gap-[6px] [@media(max-width:560px)]:grid-cols-2">
        {filter.options!.map((o) => (
          <label key={o.id} className="browse-filter-option" data-value={o.id}>
            <Checkbox checked={chosen.includes(o.id)}
              onCheckedChange={(on) => onChange(filter.options!.map((x) => x.id).filter((x) => (x === o.id ? on : chosen.includes(x))))} />
            <span className="min-w-0 truncate">{o.name}</span>
          </label>
        ))}
      </div>
    );
  }
  if (filter.kind === 'toggle') {
    return (
      <label className="browse-filter-toggle">
        <span className="min-w-0 flex-1">{filter.name}</span>
        <Switch id={id} checked={value === true} onCheckedChange={(on) => onChange(on)} />
      </label>
    );
  }
  return <Input id={id} aria-label={filter.name} value={String(value)} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.currentTarget.value)} />;
}

export function FiltersButton({ t, place }: { t: Translate; place: Place }) {
  const navigate = useNavigate();
  const source = sourceOf(place.source);
  const filters = source?.filters ?? [];
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Values>({});
  if (!source || !filters.length) return null;
  const set = Object.keys(normal(filters, place.how?.filters)).length;
  const shown = () => setDraft({ ...defaults(filters), ...normal(filters, place.how?.filters) });
  const apply = () => {
    setOpen(false);
    const chosen = addressed(normal(filters, draft as Record<string, unknown>));
    const how: How = { ...(Object.keys(chosen).length ? { filters: chosen } : {}), ...(place.how?.sort ? { sort: place.how.sort } : {}) };
    const to = addressOf({ kind: 'list', source: place.source, list: place.list, ...(place.q ? { q: place.q } : {}), ...(how.filters || how.sort ? { how } : {}) });
    if (`/${to}` !== `${location.pathname}${location.search}`) goTo(navigate, to);
  };
  const said = set ? t('browse.filters_on', { n: set }) : t('browse.filters');
  return (
    <>
      <Button id="browseFilters" variant="secondary" size="compact" coarse="40" pressedTone="primary" aria-pressed={set > 0} aria-haspopup="dialog"
        aria-label={said} data-tip={said} onClick={() => { shown(); setOpen(true); }}>
        <Funnel />{t('browse.filters')}{set > 0 && <span className="browse-filters-count tabular-nums">{set}</span>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent id="browseFiltersDialog" size="xl" aria-labelledby="browseFiltersTitle">
          <DialogHeader><DialogTitle id="browseFiltersTitle">{t('browse.filters_title', { source: source.name })}</DialogTitle></DialogHeader>
          <div className="flex flex-col gap-[14px]">
            {filters.map((f, i) => (
              <div key={f.id} className={i ? 'browse-filter flex flex-col gap-[8px] border-0 border-t border-solid border-border pt-[12px]' : 'browse-filter flex flex-col gap-[8px]'} data-filter={f.id} data-kind={f.kind}>
                {f.kind !== 'toggle' && <Eyebrow>{f.name}</Eyebrow>}
                <Field filter={f} value={draft[f.id] ?? f.default} onChange={(v) => setDraft((d) => ({ ...d, [f.id]: v }))} />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button id="browseFiltersReset" onClick={() => setDraft(defaults(filters))}>{t('common.reset')}</Button>
            <Button id="browseFiltersApply" variant="primary" onClick={apply}>{t('browse.apply')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SortPick({ t, place }: { t: Translate; place: Place }) {
  const navigate = useNavigate();
  const sorts = sourceOf(place.source)?.sorts ?? [];
  if (sorts.length < 2) return null;
  const value = sorts.some((s) => s.id === place.how?.sort) ? place.how!.sort! : sorts[0].id;
  return (
    <Select variant="toolbar" size="xs" width="content" className="browse-place-pick browse-sort-pick" id="browseSort" aria-label={t('browse.sort')} data-tip={t('browse.sort')}
      options={sorts.map((s) => ({ value: s.id, label: s.name ?? kindName(t, s.id) }))} value={value}
      onValueChange={(v) => {
        const how: How = { ...(place.how?.filters ? { filters: place.how.filters } : {}), ...(v !== sorts[0].id ? { sort: v } : {}) };
        goTo(navigate, addressOf({ kind: 'list', source: place.source, list: place.list, ...(place.q ? { q: place.q } : {}), ...(how.filters || how.sort ? { how } : {}) }));
      }} />
  );
}
