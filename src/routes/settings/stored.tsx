// stored.tsx — what the library stores, at the top of Settings → Storage: how much there is of it, and a
// ring split by kind (the original pages; the translations, study layers, covers and details; the page
// thumbnails), with each kind's size and share beside it. The library's own totals (the header's), read
// as the page shows and again 800 ms after the library's last change.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as api from '@lib/api.js';
import { formatBytes, formatCount } from '@lib/format.js';
import { useT } from '@/lib/i18n';
import { tierTally } from '@/lib/tier-tally';
import type { Totals } from '../library/data';
import { Section } from './parts';
import './stored.css';

const AGAIN_MS = 800;

function useStored() {
  const [stats, setStats] = useState<Totals['stats'] | null>(null);
  const read = useRef(() => {});
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const now = () => { (api.galleries.stats() as Promise<Totals['stats']>).then((s) => { if (live) setStats(s); }, () => {}); };
    read.current = () => { clearTimeout(timer); timer = setTimeout(now, AGAIN_MS); };
    now();
    const off = api.events.onChange(() => read.current());
    return () => { live = false; clearTimeout(timer); off(); };
  }, []);
  return stats;
}

// A share as it is said: whole, and never 0% of something.
const share = (n: number, all: number) => (!n ? '0%' : n / all < .01 ? '<1%' : `${Math.round((n / all) * 100)}%`);

export function StoredSection() {
  const t = useT();
  const stats = useStored();
  const pages = stats ? stats.totalOrig ?? stats.totalSize : 0, thumbs = stats?.totalThumbs ?? 0;
  const parts = [
    { id: 'pages', label: t('set.stored_pages'), bytes: pages },
    { id: 'other', label: t('set.stored_other'), bytes: Math.max(0, (stats?.totalSize ?? 0) - pages) },
    { id: 'thumbs', label: t('set.thumbs'), bytes: thumbs },
  ];
  const all = parts.reduce((sum, p) => sum + p.bytes, 0);
  let from = 0;
  return (
    <Section id="storedSection" title={t('set.stored')}>
      <div className="stored">
        <div className="stored-ring">
          {/* The list beside it says all of it. */}
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle className="stored-track" cx="60" cy="60" r="50" />
            {all > 0 && parts.map((p) => {
              const at = from, size = (p.bytes / all) * 100;
              from += size;
              return p.bytes > 0 && <circle key={p.id} className="stored-part" data-part={p.id} cx="60" cy="60" r="50" pathLength={100} style={{ '--at': at, '--size': size } as CSSProperties} />;
            })}
          </svg>
          <div className="stored-total"><b>{stats ? formatBytes(all) : '—'}</b><span>{t('stat.stored')}</span></div>
        </div>
        <div className="stored-words">
          <dl className="stored-counts">
            <div><dd>{stats ? formatCount(Object.keys(stats.galleries).length) : '—'}</dd><dt>{t('stat.galleries')}</dt></div>
            <div data-tip={stats ? tierTally(t, stats) : undefined}><dd>{stats ? formatCount(stats.totalImages) : '—'}</dd><dt>{t('stat.images')}</dt></div>
          </dl>
          <ul className="stored-list">
            {parts.map((p) => (
              <li key={p.id} data-part={p.id}>
                <i aria-hidden="true" /><span>{p.label}</span>
                <b>{stats ? formatBytes(p.bytes) : '—'}</b><em>{stats && all > 0 ? share(p.bytes, all) : ''}</em>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}
