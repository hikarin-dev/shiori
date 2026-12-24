// order-button.tsx — which way a series' chapters are listed, on its overview and on an item of Browse: the last first, or
// the first first. One choice for every series (settings-prefs.js chapterOrder), of what the eye sees alone: reading and
// downloading go by the series' own order.
import { ArrowDown01, ArrowDown10 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Translate } from '@/lib/i18n';

export type ChapterOrder = 'desc' | 'asc';

export function OrderButton({ t, order, onChange }: { t: Translate; order: ChapterOrder; onChange: (order: ChapterOrder) => void }) {
  const desc = order === 'desc', tip = t(desc ? 'ov.order_desc' : 'ov.order_asc');
  return (
    <Button id="chapterOrder" variant="ghost" size="icon-md" coarse="40" className="chapter-order" data-order={order} aria-label={tip} data-tip={tip} onClick={() => onChange(desc ? 'asc' : 'desc')}>
      {desc ? <ArrowDown10 /> : <ArrowDown01 />}
    </Button>
  );
}
