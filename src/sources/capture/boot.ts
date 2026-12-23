// capture/boot.ts — serve.ts as the one plain script a host puts in the page: it leaves `serveCapture` for the line the
// host adds after the source's own script (which leaves `__capture`): `serveCapture(__capture, { event, manifest })`.
import { serveCapture } from './serve.ts';

(globalThis as unknown as Record<string, unknown>).serveCapture = serveCapture;
