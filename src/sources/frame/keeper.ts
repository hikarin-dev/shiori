// frame/keeper.ts — the two frames a source runs in (host.md, The wall): a walled page that holds one frame
// and nothing else, and in that frame the source. A page's policy can't stop the page navigating itself, and
// its parent's can, which is what the outer one is for. Both are made from text, so neither has an address.
import type { Init } from './wire.ts';

/** No connection of any kind, no frame by address, and only the scripts written into the page. */
export const POLICY = "default-src 'none'; script-src 'unsafe-inline'; frame-src 'none'; form-action 'none'; base-uri 'none'";

const script = (code: string) => `<script>${code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>`;
const attribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`;

/** The source's page: the boot script, then the source's own (one script that leaves its `open` at `source`). */
export const frameHtml = (boot: string, source: string): string => `${head}${script(boot)}${script(source)}`;
/** The walled page around it. */
export const keeperHtml = (frame: string): string => `${head}<iframe sandbox="allow-scripts" srcdoc="${attribute(frame)}"></iframe>`;

export interface Frame { port: MessagePort; close(): void }

/** Opens a source's frame in `doc` and hands back the one port to it. */
export function openFrame(doc: Document, boot: string, source: string, init: Init): Promise<Frame> {
  const keeper = doc.createElement('iframe');
  keeper.setAttribute('sandbox', 'allow-scripts');
  keeper.hidden = true;
  keeper.srcdoc = keeperHtml(frameHtml(boot, source));
  return new Promise((resolve, reject) => {
    keeper.addEventListener('load', () => {
      const inner = keeper.contentWindow?.[0];
      if (!inner) { keeper.remove(); reject(new Error('the source\'s frame didn\'t open')); return; }
      const { port1, port2 } = new MessageChannel();
      inner.postMessage(init, '*', [port2]);
      resolve({ port: port1, close: () => { port1.close(); keeper.remove(); } });
    }, { once: true });
    doc.body.append(keeper);
  });
}
