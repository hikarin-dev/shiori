// reader-x/budget.ts — what engine X may use of the machine (plans/reader-engine-x.md §3a). The baseline is the
// same browser playing a video on a video streaming site (phase 0, measured 2026-12-14 on the owner's PC: 32
// threads, 32 GB, a discrete GPU; Chrome, 2560×1440):
//   1440p playing  renderer + GPU process 718 MB, GPU memory 300–317 MB, CPU 0.35 of a core
//   2160p playing  932 MB, 441–493 MB, 0.38 of a core;   2160p seeking  1175 MB, ≤ 637 MB, 0.57 of a core
// The engine's ceiling is the 4K video's while seeking plus about 25 %: renderer + GPU process ≤ 1470 MB, GPU
// memory ≤ 800 MB. Its own pictures are what it can count of that: the pages on the GPU (TEXTURE_MB) and the
// pages' files kept in memory (FILES_MB), the rest being the browser's own (a blank reader's renderer + GPU
// process is some 400 MB). Fixed figures, not a share of a big machine; less where the browser says the machine
// has less memory (navigator.deviceMemory, which says 8 for anything from 8 GB up). Decoding: about half the
// cores, at most 8 (a 4-core laptop 2), more only by the person's choice (Settings → Reader, the experimental
// engine's decode threads).
export const BASELINE = { processMB: 1175, gpuMB: 637, cpuCores: 0.57 } as const;
export const CEILING = { processMB: 1470, gpuMB: 800 } as const;
const TEXTURE_MB = 112, FILES_MB = 128;

export type Budget = { textureBytes: number; fileBytes: number; threads: number; maxThreads: number };

// The decode threads the engine starts with: the person's choice where they made one (1 to every core).
export const defaultThreads = (cores = navigator.hardwareConcurrency || 4) => Math.max(1, Math.min(8, Math.floor(cores / 2)));
export function budget(chosenThreads?: number | null): Budget {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = Number((navigator as unknown as { deviceMemory?: number }).deviceMemory) || 8;
  const share = Math.min(1, Math.max(0.25, mem / 8));   // 4 GB: half; 2 GB: a quarter
  const threads = chosenThreads && chosenThreads > 0 ? Math.min(cores, Math.round(chosenThreads)) : defaultThreads(cores);
  return { textureBytes: Math.round(TEXTURE_MB * share * 2 ** 20), fileBytes: Math.round(FILES_MB * share * 2 ** 20), threads, maxThreads: cores };
}
