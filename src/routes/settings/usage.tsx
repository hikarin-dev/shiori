// Settings → Translation's Usage section: the linked account's plan, the pages left of each of its
// limits (with what is left as a bar) and when each starts again, then its other limits. Nothing
// until the translation server answers for an account.
import { useEffect } from 'react';
import { countdown, fullestWindow } from '@lib/translate-usage.js';
import { Progress } from '@/components/ui/progress';
import { SettingRow } from '@/components/ui/setting-row';
import { useT } from '@/lib/i18n';
import { refreshUsage, useFreshUsage, useSecondsSince, usageFormat } from '@/lib/usage';
import { Section } from './parts';

const WINDOW_NAME = { hour: 'usage.hour', day: 'usage.day', month: 'usage.month' } as const;

// `account`: whose figures these are (the address and key they are asked with).
export function UsageSection({ account }: { account: string }) {
  const t = useT();
  const { usage, at } = useFreshUsage();
  useEffect(() => refreshUsage(), [account]);
  const first = usage?.windows.reduce<number | null>((a, w) => (w.resets_in == null ? a : Math.min(a ?? Infinity, w.resets_in)), null) ?? null;
  const ago = useSecondsSince(at, first != null, first);
  if (!usage) return null;
  const { count, lang } = usageFormat(t);
  const value = (label: string, n: string) => <SettingRow key={label} kind="switch" label={label} control={<span className="text-12 text-foreground tabular-nums">{n}</span>} />;
  return (
    <Section id="translateUsage" title={t('usage.title')} aside={<span id="usagePlan" className="ml-auto text-11.5 text-muted-foreground">{usage.plan}</span>}>
      {!fullestWindow(usage) && value(t('usage.pages'), t('usage.no_limit'))}
      {usage.windows.map((w) => {
        const left = Math.max(0, w.left - usage.held);   // less what the translations running now will use
        const name = t(WINDOW_NAME[w.window]), said = t('usage.left_of', { n: count(left), total: count(w.limit) });
        return (
          <SettingRow key={w.window} data-window={w.window} label={name}
            description={<span className="tabular-nums">{w.resets_in == null ? t('usage.unused') : t('usage.resets_in', { time: countdown(w.resets_in - ago, lang) })}</span>}
            control={(
              <div className="flex flex-col gap-[7px]">
                <span className="text-12 text-foreground tabular-nums">{said}</span>
                <Progress tone="accent" value={Math.round((left / w.limit) * 100)} aria-label={`${name}: ${said}`} />
              </div>
            )} />
        );
      })}
      {usage.extra > 0 && value(t('usage.extra'), count(usage.extra))}
      {usage.pagesPerJob != null && value(t('usage.per_job'), count(usage.pagesPerJob))}
      {usage.jobsAtOnce != null && value(t('usage.at_once'), count(usage.jobsAtOnce))}
    </Section>
  );
}
