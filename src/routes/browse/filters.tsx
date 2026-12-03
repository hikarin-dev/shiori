// A source's filters and its search's order, beside a grid's heading (./place.tsx Heading), for a source that declares
// them (app/js/browse.js filtersOf, sortsOf; app/js/sources/README.md):
//
// Filters: a button (how many are set on it, pressed while any is), where the grid's source has filters that apply
// there (data.ts whereOf: its search's while it searches, else its list's own, else its search's: a filtered browse),
// opening a dialog of the app's, as the library's filter is (../library/filter-dialog.tsx): a section a filter, by its
// kind (a one-of's Select, a many-of's options to tick, a toggle's switch, a text's field); Apply goes to the grid
// with them (the query kept), Reset puts every one back to its default (Apply then goes to it without them). Closing
// it otherwise changes nothing. Each a new entry, as a search is. A filter or an option the source names is shown by
// that name; one it doesn't, by the page's own word (a weekday's in the app's language).
//
// Sort: while the grid is a search (or a filtered browse) of a source whose search takes an order, a Select of its
// orders, the first the source's own; another chosen goes to that search in it.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Funnel } from 'lucide-react';
import { valuesOf } from '@lib/browse.js';
import { getLang } from '@lib/i18n.js';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Eyebrow } from '@/components/ui/text';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { addressOf, kindName, offered, sources, whereOf, type Filter, type How } from './data';

type Values = Record<string, string | string[] | boolean>;
const normal = valuesOf as unknown as (filters: Filter[], given?: Record<string, unknown>) => Values;
// A filter's values as the address keeps them (a list of strings each).
const addressed = (values: Values): Record<string, string[]> =>
  Object.fromEntries(Object.entries(values).map(([id, v]) => [id, Array.isArray(v) ? v : [typeof v === 'boolean' ? (v ? '1' : '0') : v]]));
const defaults = (filters: Filter[]): Values => Object.fromEntries(filters.map((f) => [f.id, f.default]));

type Place = { source: string; list: string; q?: string; how?: How };
const sourceOf = (id: string) => sources().find((s) => s.id === id);

// How many of the filters the grid offers the address sets (not at their defaults).
export const filtersSet = (place: Place) => Object.keys(normal(offered(place.source, whereOf(place.source, place.list, place.q)), place.how?.filters)).length;

// A filter's name and an option's: the source's, else the page's own word (browse.filter.<id>, browse.option.<id>; a
// weekday's, mon … sun, in the app's language), else the id.
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const wordOf = (t: Translate, key: string, id: string) => { const said = t(key); return said !== key ? said : id; };
const filterName = (t: Translate, f: Filter) => f.name ?? wordOf(t, `browse.filter.${f.id}`, f.id);
function optionName(t: Translate, o: { id: string; name: string | null }) {
  if (o.name != null) return o.name;
  const day = WEEKDAYS.indexOf(o.id);
  // (1 January 2023 was a Sunday.)
  return day >= 0 ? new Intl.DateTimeFormat(getLang(), { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + day))
    : wordOf(t, `browse.option.${o.id}`, o.id);
}

function Field({ t, filter, value, onChange }: { t: Translate; filter: Filter; value: string | string[] | boolean; onChange: (v: string | string[] | boolean) => void }) {
  const id = `browseFilter-${filter.id}`, name = filterName(t, filter);
  if (filter.kind === 'one') {
    return <Select id={id} aria-label={name} value={String(value)} options={filter.options!.map((o) => ({ value: o.id, label: optionName(t, o) }))} onValueChange={(v) => onChange(v)} />;
  }
  if (filter.kind === 'many') {
    const chosen = value as string[];
    return (
      <div id={id} role="group" aria-label={name} className="browse-filter-options grid grid-cols-4 gap-[6px] [@media(max-width:560px)]:grid-cols-2">
        {filter.options!.map((o) => (
          <label key={o.id} className="browse-filter-option" data-value={o.id}>
            <Checkbox checked={chosen.includes(o.id)}
              onCheckedChange={(on) => onChange(filter.options!.map((x) => x.id).filter((x) => (x === o.id ? on : chosen.includes(x))))} />
            <span className="min-w-0 truncate">{optionName(t, o)}</span>
          </label>
        ))}
      </div>
    );
  }
  if (filter.kind === 'toggle') {
    return (
      <label className="browse-filter-toggle">
        <span className="min-w-0 flex-1">{name}</span>
        <Switch id={id} checked={value === true} onCheckedChange={(on) => onChange(on)} />
      </label>
    );
  }
  return <Input id={id} aria-label={name} value={String(value)} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.currentTarget.value)} />;
}

export function FiltersButton({ t, place }: { t: Translate; place: Place }) {
  const navigate = useNavigate();
  const source = sourceOf(place.source);
  const where = whereOf(place.source, place.list, place.q);
  const filters = offered(place.source, where);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Values>({});
  if (!source || !filters.length) return null;
  const set = filtersSet(place);
  const shown = () => setDraft({ ...defaults(filters), ...normal(filters, place.how?.filters) });
  const apply = () => {
    setOpen(false);
    const chosen = addressed(normal(filters, draft as Record<string, unknown>));
    const how: How = { ...(Object.keys(chosen).length ? { filters: chosen } : {}), ...(place.how?.sort && where === 'search' ? { sort: place.how.sort } : {}) };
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
                {f.kind !== 'toggle' && <Eyebrow>{filterName(t, f)}</Eyebrow>}
                <Field t={t} filter={f} value={draft[f.id] ?? f.default} onChange={(v) => setDraft((d) => ({ ...d, [f.id]: v }))} />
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
