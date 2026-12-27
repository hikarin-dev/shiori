// tier-tally.ts — the tip of a count of the library's images (the library header's, Settings → Storage's): its images
// tallied by resolution tier, every tier listed. A gallery's pages count in the tier of its typical (median) page; ones
// not sized yet are tallied apart. (1.3's _tierTally.)
import { TIERS, describePage } from '@lib/page-size.js';
import { formatCount } from '@lib/format.js';
import { getLang } from '@lib/i18n.js';
import type { Translate } from '@/lib/i18n';
import type { Totals } from '@/routes/library/data';

type Tier = { id: string; max: number };
export function tierTally(t: Translate, stats: Totals['stats']) {
  const tiers = TIERS as unknown as Tier[];
  const byTier = new Map(tiers.map((tier) => [tier.id, 0]));
  let unsized = 0;
  for (const g of Object.values(stats.galleries)) {
    if (!g.count) continue;
    const tier = (describePage(g.medianPage as never) as { tier?: string } | null)?.tier;
    if (tier) byTier.set(tier, byTier.get(tier)! + g.count); else unsized += g.count;
  }
  const mp = (n: number) => n.toLocaleString(getLang(), { maximumFractionDigits: 1 });
  const range = (i: number) => (i === 0 ? `< ${mp(tiers[0].max)} MP`
    : tiers[i].max === Infinity ? `≥ ${mp(tiers[i - 1].max)} MP` : `${mp(tiers[i - 1].max)}–${mp(tiers[i].max)} MP`);
  const rows: [string, number][] = tiers.map((tier, i) => [`${tier.id}\v${range(i)}`, byTier.get(tier.id)!]);
  if (unsized) rows.push([t('lib.tier_unsized'), unsized]);
  const pct = (n: number) => {
    const p = stats.totalImages ? n / stats.totalImages * 100 : 0;
    return n && p < 1 ? '<1%' : `${Math.round(p)}%`;
  };
  // Percentages padded to one width with figure spaces (digit-wide, never collapsed), so the
  // right-aligned values keep their "·" in one column.
  const width = Math.max(...rows.map(([, n]) => pct(n).length));
  return [t('lib.images_by_tier'), ...rows.map(([label, n]) => `${label}\t${formatCount(n)} · ${pct(n).padStart(width, ' ')}`)].join('\n');
}
