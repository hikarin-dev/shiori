// One live decoder per visible animation. Keep at most one future frame,
// and let the renderer sleep between frame deadlines.
import type { PageFile } from './page-file';

type Decoder = {
  completed: Promise<void>;
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; repetitionCount: number } | null };
  decode(options: { frameIndex: number }): Promise<{ image: VideoFrame }>;
  close(): void;
};

export function playAnimation(file: PageFile, type: string, width: number, height: number,
  paint: (frame: VideoFrame | ImageBitmap) => void, fallback: () => void, ended: () => void) {
  const Codec = (globalThis as unknown as { ImageDecoder?: new(init: object) => Decoder }).ImageDecoder;
  let decoder: Decoder | undefined, stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined, resume: (() => void) | undefined;
  async function play() {
    if (!Codec) throw new Error('No animation decoder');
    const data = file instanceof Blob ? file.stream() : file.data;
    decoder = new Codec({ type, data, preferAnimation: true });
    // A streamed track can advertise just its first frame until EOF.
    await Promise.all([decoder.tracks.ready, decoder.completed]);
    if (stopped) return;
    const track = decoder.tracks.selectedTrack;
    if (!track || track.frameCount < 2) throw new Error('Animation track unavailable');
    let due = performance.now();
    for (let loop = 0; loop <= track.repetitionCount; loop++) {
      for (let i = 0; i < track.frameCount; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        let scaled: ImageBitmap | undefined;
        try {
          if (stopped) return;
          if (image.displayWidth !== width || image.displayHeight !== height) {
            scaled = await createImageBitmap(image, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
          }
          if (stopped) return;
          const wait = due - performance.now();
          if (wait > 0) await new Promise<void>(resolve => {
            resume = resolve;
            timer = setTimeout(resolve, wait);
          });
          if (stopped) return;
          paint(scaled ?? image);
          // WebCodecs uses microseconds. Don't rush through a backlog
          // of frames after a stall, or spin on a missing duration.
          due = Math.max(due, performance.now() - 8) + Math.max(10, (image.duration || 100000) / 1000);
        } finally {
          scaled?.close();
          image.close();
        }
      }
    }
  }
  function close() {
    decoder?.close();
    decoder = undefined;
    clearTimeout(timer);
    resume?.();
    resume = undefined;
  }
  void play().catch(() => { if (!stopped) fallback(); }).finally(() => {
    close();
    if (!stopped) ended();
  });
  return () => { stopped = true; close(); };
}
