// frame/relay.ts — the page of a source's window, for a host that gives each source's frame a window of its own
// on a walled session (Shiori Desktop). It opens the two frames as keeper.ts does and hands the one port to the
// host beside the page, which carries it to the library's side. It is sent what to open by that same host: the
// frame's boot script, the source's script and the frame's first message. Both talk to it on its own window, so
// nothing a frame in it posts is taken for theirs.
import { openFrame } from './keeper.ts';
import type { Init } from './wire.ts';

interface Open { shioriRelay: 'open'; boot: string; source: string; init: Init }

addEventListener('message', function first(event: MessageEvent) {
  const open = event.data as Open | null;
  if (event.source !== window || open?.shioriRelay !== 'open') return;
  removeEventListener('message', first);
  openFrame(document, open.boot, open.source, open.init).then(
    (frame) => window.postMessage({ shioriRelay: 'port' }, '*', [frame.port]),
    () => window.postMessage({ shioriRelay: 'failed' }, '*'),
  );
});
