// reader-x/advanced-options.ts — the choices of the experimental engine's advanced settings (plans/reader-engine-x.md
// §3b), as Settings → Reader and the reader's own settings list them: decode threads, automatic (about half the cores,
// at most 8) or 1 to every core; the pages' GPU memory and their files' RAM, automatic (from the machine's memory) or
// more, up to a ceiling (budget.ts).
import { formatCount } from '@lib/format.js';
import { defaultThreads, autoGpuMB, autoRamMB, gpuSteps, ramSteps } from './budget';

type Translate = (key: string, vars?: Record<string, string | number>) => string;
export type Option = { value: string; label: string };

export function threadOptions(t: Translate): Option[] {
  const cores = navigator.hardwareConcurrency || 4;
  return [{ value: 'auto', label: t('set.engine_x_auto', { n: String(formatCount(defaultThreads(cores))) }) },
    ...Array.from({ length: cores }, (_, i) => ({ value: String(i + 1), label: String(formatCount(i + 1)) }))];
}
const mbOptions = (t: Translate, auto: number, steps: number[]): Option[] =>
  [{ value: 'auto', label: t('set.engine_x_auto', { n: `${formatCount(auto)} MB` }) }, ...steps.map((mb) => ({ value: String(mb), label: `${formatCount(mb)} MB` }))];
export const gpuOptions = (t: Translate) => mbOptions(t, autoGpuMB(), gpuSteps());
export const ramOptions = (t: Translate) => mbOptions(t, autoRamMB(), ramSteps());
