// reader-x/budget.ts — what engine X may use of the machine (plans/reader-engine-x.md §3a). The baseline is the
// same browser playing a video on a video streaming site (phase 0, measured 2026-12-14 on the owner's PC: 32
// threads, 32 GB, a discrete GPU; Chrome, 2560×1440):
//   1440p playing  renderer + GPU process 718 MB, GPU memory 300–317 MB, CPU 0.35 of a core
//   2160p playing  932 MB, 441–493 MB, 0.38 of a core;   2160p seeking  1175 MB, ≤ 637 MB, 0.57 of a core
// The reference ceiling is the 4K video's while seeking plus about 25 %: renderer + GPU process ≤ 1470 MB, GPU
// memory ≤ 800 MB. Its own pictures are what it can count of that: the pages on the GPU (TEXTURE_MB) and the
// pages' files kept in memory (FILES_MB), the rest being the browser's own (a blank reader's renderer + GPU
// process is some 400 MB). Fixed figures, not a share of a big machine; less where the browser says the machine
// has less memory (navigator.deviceMemory, which says 8 for anything from 8 GB up). Decoding: about half the
// cores, at most 8 (a 4-core laptop 2), more while more speed it up (render-worker.ts tuneBusy, up to 12 and leaving one core
// free if possible) or by the person's choice (Settings → Reader, the experimental engine's decode threads). TEXTURE_MB was 112
// until 2026-12-14: the GPU process then reached 802 MB moving; at 96 it keeps to 703–781.
// Hardware targets for testing. These are sizing assumptions, not enforced system requirements.
// Minimum target: 4 logical CPUs, 8 GiB system RAM, an integrated GPU at 1080p. Starts with 2 decoders.
// Recommended target: 8+ logical CPUs, 16 GiB RAM, accelerated WebGPU at 1440p. Starts with 4–8 decoders.
// At least 140 display refreshes per second are needed to show 140 distinct single pages in a second.
// Automatic keeps the same cache limits above 8 GiB because the browser can report 8 for both machines.
// The smaller 2 and 4 GiB profiles reduce the caches further. Test them in reader-engine-x-budget.test.mjs.
export const BASELINE = { processMB: 1175, gpuMB: 637, cpuCores: 0.57 } as const;
export const CEILING = { processMB: 1470, gpuMB: 800 } as const;

// Don't let a single expensive frame change the queue. Three slow frames
// in a run, a delayed input or a pen stroke reserve time for interaction.
// Recovery waits a quarter second after the last pressure signal.
export function interactionBudget() {
  let slow = 0, until = 0;
  function pause(now: number) { until = now + 250; }
  function frame(now: number, moving: boolean, dt: number, uploadMs: number) {
    slow = !moving ? 0 : dt > 24 || uploadMs > 18 ? Math.min(3, slow + 1) : Math.max(0, slow - 1);
    if (slow === 3) pause(now);
    return { limited: now < until, canGrow: now >= until && !slow };
  }
  return { pause, frame };
}
// (a view's text costs the GPU its glyphs' atlas, 4 MB growing to a sixth of the pages' budget (render-thread.ts
// atlasCap): taken from the pages' budget while it is on)
const TEXTURE_MB = 96, FILES_MB = 128;
// Advanced settings (Settings → Reader, the reader's settings; plans/reader-engine-x.md §3b): the GPU's budget for the
// pages and the RAM's for their files, Automatic or the person's own, up to a ceiling: the GPU's what the ceiling
// above leaves past a blank reader's GPU process (some 400 MB) and its own pictures in flight; the RAM's an eighth
// of the machine's memory (navigator.deviceMemory says 8 for anything from 8 GB up: 1 GB here).
const GPU_STEPS = [128, 192, 256, 384], RAM_STEPS = [192, 256, 384, 512, 768, 1024];
export const GPU_KEY = 'readerEngineXGpu', RAM_KEY = 'readerEngineXRam';
const memGB = () => Number(localStorage.getItem('shiori:readerEngineXMemory')) || Number((navigator as unknown as { deviceMemory?: number }).deviceMemory) || 8;
const shareOf = (mem: number) => Math.min(1, Math.max(0.25, mem / 8));   // 4 GB: half; 2 GB: a quarter
export const autoGpuMB = () => Math.round(TEXTURE_MB * shareOf(memGB()));
export const autoRamMB = () => Math.round(FILES_MB * shareOf(memGB()));
export const gpuSteps = () => GPU_STEPS.filter((mb) => mb > autoGpuMB());
export const ramSteps = () => RAM_STEPS.filter((mb) => mb > autoRamMB() && mb <= memGB() * 128);
const chosen = (key: string, steps: number[]) => { const v = Number(localStorage.getItem(`shiori:${key}`)); return steps.includes(v) ? v : 0; };

// Allow fast WebGPU turns and compact GPU strips to move 32 MiB from
// queued decodes into reusable page textures. A full automatic paired
// strip may use a second idle 32 MiB. Both come out of DECODE_BYTES.
// Missing hardware information, small profiles and manual limits stay fixed.
export function burstBytes() {
  const memory = Number(localStorage.getItem('shiori:readerEngineXMemory')) ||
    (navigator as unknown as { deviceMemory?: number }).deviceMemory || 0;
  if ((navigator.hardwareConcurrency || 0) < 8 || memory < 8 || chosen(GPU_KEY, gpuSteps())) return 0;
  return 32 * 2 ** 20;
}

// Compact fitted pages or the first screen of a tall page can be about
// as small as the file. Let them use one quarter of the automatic file budget
// while the GPU keeps up. Respect either manual cache setting.
export function fileReserveBytes() {
  return chosen(RAM_KEY, ramSteps()) ? 0 : Math.min(burstBytes(), FILES_MB * 2 ** 20 / 4);
}

// A fit can hold the full decoded source even when only the first
// screen is uploaded. A pair of 28.6 MP sources needs about 219 MiB.
// Reassign file space only when another worker can actually use it.
export const DECODE_BYTES = 160 * 2 ** 20;
export function decodeReserveBytes(bytes: number, paired: boolean, workers: number, available: number, reserve: number) {
  if (!reserve || bytes <= 0 || workers < 2) return 0;
  const jobs = Math.floor(available / bytes);
  if (jobs < 1 || jobs >= workers || (jobs > 1 && !paired)) return 0;
  // Leave a quarter for textures whenever a single quarter suffices.
  // Only go further to avoid decoding one large source at a time.
  const needed = (jobs + 1) * bytes - available;
  if (needed <= reserve) return reserve;
  return jobs === 1 && needed <= 2 * reserve ? 2 * reserve : 0;
}

// threads: those started with; adapt: whether the engine may add more while they speed it up (Automatic), up to
// maxThreads (up to 12 automatic workers, leaving a logical CPU free where possible)
export type Budget = { textureBytes: number; fileBytes: number; threads: number; maxThreads: number; adapt: boolean };

// The decode threads the engine starts with: the person's choice where they made one (1 to every core).
// Automatic starts with half the cores (at least 2, at most 8) and adds more while pages are made faster for it
// (render-worker.ts, tune): the owner, 2026-12-14, "being aggressive is fine, since it's only heavy during heavy
// scrolling".
export const defaultThreads = (cores = navigator.hardwareConcurrency || 4) => Math.max(Math.min(2, cores), Math.min(8, Math.floor(cores / 2)));
export function budget(chosenThreads?: number | null): Budget {
  const cores = navigator.hardwareConcurrency || 4;
  const threads = chosenThreads && chosenThreads > 0 ? Math.min(cores, Math.round(chosenThreads)) : defaultThreads(cores);
  const adapt = !(chosenThreads && chosenThreads > 0);
  const gpu = (chosen(GPU_KEY, gpuSteps()) || autoGpuMB()) * 2 ** 20, ram = (chosen(RAM_KEY, ramSteps()) || autoRamMB()) * 2 ** 20;
  return { textureBytes: gpu, fileBytes: ram, threads, maxThreads: Math.max(threads, Math.min(12, cores - 1)), adapt };
}
