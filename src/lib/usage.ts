// usage.ts — the app's one usage store (usage-store.ts), asking the translation server this library
// is set to, and the hooks that read it.
import { useEffect, useState, useSyncExternalStore } from 'react';
import * as platform from '@lib/platform.js';
import { formatCount } from '@lib/format.js';
import { getLang } from '@lib/i18n.js';
import { hasConfiguredServer, serverUrlFromSettings } from '@lib/translate.js';
import { getUsage } from '@lib/translate-usage.js';
import { createUsageStore, type Usage } from './usage-store';

export type { Usage, UsageWindow } from './usage-store';

export async function askUsage(): Promise<Usage | null> {
  const { translateSettings } = await platform.kv.get(['translateSettings']) as { translateSettings?: Record<string, unknown> };
  if (!hasConfiguredServer(translateSettings)) return null;
  return getUsage(serverUrlFromSettings(translateSettings), translateSettings) as Promise<Usage | null>;
}

const store = createUsageStore({ ask: askUsage, jobs: platform.jobs as never, now: Date.now });
export const refreshUsage = () => { void store.ask(); };

export const useUsage = () => useSyncExternalStore(store.subscribe, store.get);
// The same, kept fresh while the component shows.
export function useFreshUsage() {
  useEffect(() => store.watch(), []);
  return useUsage();
}

// Seconds since `at`, each second while `on`. Asked again once `until` seconds have gone: a window starts again.
export function useSecondsSince(at: number, on: boolean, until: number | null = null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on, at]);
  const ago = Math.max(0, (now - at) / 1000);
  const over = on && until != null && ago > until + 1;
  useEffect(() => { if (over) refreshUsage(); }, [over]);
  return ago;
}

// How usage is written (translate-usage.js usageLine).
export const usageFormat = (t: (key: string, vars?: Record<string, string | number>) => string) => ({ t, count: (n: number) => formatCount(n), lang: getLang() });
