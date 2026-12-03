// The overview's details line and tags table (./hero.tsx), drawn the same by Browse's item view (src/routes/browse/item.tsx)
// from a source's details: no `on` there, so nothing is pressed, edited or added. Looks: ./gallery.css.
import { memo, type MouseEvent } from 'react';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import type { Translate } from '@/lib/i18n';
import { MetaIconOf } from './icons';
import type { HeroOn } from './hero';
import type { MetaItem, TagRow } from './view';
import './gallery.css';

// What a press on them does in edit mode (the hero's own).
type Pressed = Pick<HeroOn, 'tag' | 'addTag'>;

// A tag pressed in edit mode: the tag editor on it, or with Shift its removal (a link outside it).
const pressTag = (on: Pressed, tag: { type: string; name: string }) => (e: MouseEvent) => { e.preventDefault(); on.tag(tag, e.shiftKey); };

// The details; in edit mode the category and the rating are tags to press (the Tag's editable form,
// set over the words it stands in, so nothing shifts).
export function MetaLine({ items, editing = false, on }: { items: MetaItem[]; editing?: boolean; on?: Pressed }) {
  return (
    <div className="ov-meta-line">
      {items.map((item, i) => {
        const props = { className: cn('ov-meta-item', item.cls), 'data-tip': item.tip || undefined, 'data-tip-badge': item.badge || undefined,
          'data-tag-type': item.tag?.type, 'data-tag-name': item.tag?.name };
        const inner = <><MetaIconOf icon={item.icon} /><span>{item.text}</span></>;
        return editing && on && item.tag
          ? <Tag key={`${item.icon}-${i}`} variant="ghost" removable onClick={pressTag(on, item.tag)} {...props}>{inner}</Tag>
          : <span key={`${item.icon}-${i}`} {...props}>{inner}</span>;
      })}
    </div>
  );
}

export const TagTable = memo(function TagTable({ t, rows, editing = false, on }: { t: Translate; rows: TagRow[] | null; editing?: boolean; on?: Pressed }) {
  const add = on && <Tag variant="add" className="ov-chip ov-chip-add" data-tip={t('card.tip_addtag')} onClick={on.addTag}>+</Tag>;
  if (!rows) return <div className="ov-tag-table no-tags" id="ovTags"><div className="ov-tag-chips ov-tag-add-only">{add}</div></div>;
  return (
    <div className="ov-tag-table" id="ovTags">
      {rows.map((row, r) => (
        <div className="ov-tag-row" key={row.label}>
          <span className="ov-tag-label">{row.label}</span>
          <div className="ov-tag-chips">
            {row.chips.map((chip) => (
              <Tag key={chip.key} href={chip.href} className="ov-chip" data-type={chip.type} data-name={chip.name} count={chip.count ?? undefined}
                removable={editing} onClick={editing && on ? pressTag(on, { type: chip.type, name: chip.name }) : undefined}>{chip.text}</Tag>
            ))}
            {r === rows.length - 1 && add}
          </div>
        </div>
      ))}
    </div>
  );
});

